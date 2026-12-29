import { expect, test } from "@playwright/test";
import { esperarVistaLista, medirOverflowX } from "./utils/esperas";
import { instalarMockTauriEnPagina } from "./utils/mockTauri";

test.describe("Ajustes UX de POS, tipografía y marca", () => {
  test("las filas virtuales del POS no se superponen ni dejan huecos y la sidebar colapsada ocupa el ancho", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "worst", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");
    await expect(page.locator(".pos-virtual-fila").first()).toBeVisible();

    const filas = await page.evaluate(() => {
      const nodos = Array.from(document.querySelectorAll<HTMLElement>(".pos-virtual-fila"));
      const tops = nodos
        .map((n) => ({ top: n.getBoundingClientRect().top, bottom: n.getBoundingClientRect().bottom }))
        .sort((a, b) => a.top - b.top);
      const pitch = tops.length >= 2 && tops[0] && tops[1] ? tops[1].top - tops[0].top : 0;
      const hueco =
        tops.length >= 2 && tops[0] && tops[1] ? tops[1].top - tops[0].bottom : 0;
      const primeraFila = document.querySelector<HTMLElement>(".pos-virtual-fila .pos-productos-grid");
      const columnas = primeraFila
        ? getComputedStyle(primeraFila).gridTemplateColumns.split(" ").filter(Boolean).length
        : 0;
      return {
        cantidad: nodos.length,
        pitch,
        hueco,
        tarjetas: primeraFila?.children.length ?? 0,
        columnas,
      };
    });
    expect(filas.cantidad).toBeGreaterThanOrEqual(2);
    expect(filas.pitch).toBeGreaterThan(60);
    expect(filas.pitch).toBeLessThan(150);
    expect(filas.hueco).toBeLessThan(30);
    expect(filas.tarjetas).toBe(filas.columnas);

    const scrollEstable = await page.evaluate(async () => {
      const cont = document.querySelector<HTMLElement>(".pos-productos-scroll");
      if (!cont) return { ok: false, motivo: "sin contenedor de productos" };
      const antes = cont.scrollHeight;
      cont.scrollTop = 240;
      await new Promise((r) => setTimeout(r, 300));
      const medio = cont.scrollHeight;
      cont.scrollTop = 480;
      await new Promise((r) => setTimeout(r, 300));
      const despues = cont.scrollHeight;
      return {
        ok:
          cont.scrollHeight > cont.clientHeight + 20 &&
          cont.scrollTop > 0 &&
          antes === medio &&
          medio === despues,
        motivo: `sh=${antes}/${medio}/${despues}, st=${cont.scrollTop}`,
      };
    });
    expect(scrollEstable.ok, scrollEstable.motivo).toBe(true);

    const columnasAntes = filas.columnas;
    await page.getByRole("button", { name: "Contraer barra lateral" }).click();
    await expect(page.locator(".app-shell.sidebar-colapsada")).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const grid = document.querySelector<HTMLElement>(
            ".pos-virtual-fila .pos-productos-grid",
          );
          return grid
            ? getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length
            : 0;
        }),
      )
      .toBeGreaterThan(columnasAntes);

    const sinHuecoLateral = await page.evaluate(() => {
      const grid = document.querySelector<HTMLElement>(".pos-virtual-fila .pos-productos-grid");
      if (!grid) return { ok: false, motivo: "sin grilla" };
      const cols = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length;
      const padres = Array.from(document.querySelectorAll<HTMLElement>(".pos-virtual-fila"));
      const fila = padres.find((p) => p.querySelector(".pos-productos-grid") === grid);
      const tarjetas = fila ? Array.from(fila.querySelectorAll<HTMLElement>(".pos-prod-card")) : [];
      const ultima = tarjetas[tarjetas.length - 1];
      const rGrid = grid.getBoundingClientRect();
      const rUlt = ultima?.getBoundingClientRect();
      return {
        ok: Boolean(
          tarjetas.length === cols &&
            rUlt &&
            Math.abs(rGrid.right - rUlt.right) <= 2,
        ),
        motivo: `tarjetas=${tarjetas.length}, cols=${cols}, gap=${rUlt ? Math.round(rGrid.right - rUlt.right) : -1}`,
      };
    });
    expect(sinHuecoLateral.ok, sinHuecoLateral.motivo).toBe(true);
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
  });

  test("la escala de texto XL y el logo ArgenPOS responden al tema", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, {
      escenario: "demo",
      rol: "admin",
      tema: "papel",
      paleta: "argenpos",
    });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");

    const fillLogo = () =>
      page.evaluate(() => {
        const rect = document.querySelector<SVGRectElement>(".sb-brand svg rect");
        return rect ? getComputedStyle(rect).fill : "";
      });
    const logoPapel = await fillLogo();
    expect(logoPapel).not.toBe("");
    expect(logoPapel).not.toBe("rgb(29, 78, 216)");

    await page.locator(".sidebar-desktop .menu-usuario-trigger").click();
    await page.getByRole("menuitemradio", { name: "Texto extra grande" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.texto))
      .toBe("extra");
    const tamanoRoot = await page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
    expect(tamanoRoot).toBe("18px");
    const grillaXl = await page.evaluate(() => {
      const filas = Array.from(document.querySelectorAll<HTMLElement>(".pos-virtual-fila"))
        .map((n) => n.getBoundingClientRect())
        .sort((a, b) => a.top - b.top);
      const primera = filas[0];
      const segunda = filas[1];
      const grid = document.querySelector<HTMLElement>(".pos-virtual-fila .pos-productos-grid");
      const card = document.querySelector<HTMLElement>(".pos-prod-card");
      return {
        hueco: primera && segunda ? segunda.top - primera.bottom : 999,
        cardDentroDeFila: Boolean(primera && card && card.getBoundingClientRect().bottom <= primera.bottom + 1),
        columnasOk: Boolean(grid && grid.children.length === getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length),
      };
    });
    expect(grillaXl.hueco).toBeLessThan(30);
    expect(grillaXl.cardDentroDeFila).toBe(true);
    expect(grillaXl.columnasOk).toBe(true);

    await page.locator(".sidebar-desktop .menu-usuario-trigger").click();
    await page.getByRole("menuitemradio", { name: "Tema Obsidiana (oscuro)" }).click();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.theme))
      .toBe("obsidiana");
    const logoNoche = await fillLogo();
    expect(logoNoche).not.toBe(logoPapel);
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
  });
});
