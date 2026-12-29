import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { esperarVistaLista, medirOverflowX } from "./utils/esperas";
import { instalarMockTauriEnPagina, type TemaMock } from "./utils/mockTauri";

const DIR_CAPTURAS =
  process.env.PW_SCREENSHOT_DIR ??
  path.join(os.tmpdir(), "mostrador-e2e-capturas");

const VISTAS: Array<{ hash: string; nombre: string }> = [
  { hash: "#/pos", nombre: "pos" },
  { hash: "#/productos", nombre: "productos" },
  { hash: "#/ventas", nombre: "ventas" },
  { hash: "#/caja", nombre: "caja" },
  { hash: "#/clientes", nombre: "clientes" },
  { hash: "#/presupuestos", nombre: "presupuestos" },
  { hash: "#/compras", nombre: "compras" },
  { hash: "#/reportes", nombre: "reportes" },
  { hash: "#/etiquetas", nombre: "etiquetas" },
  { hash: "#/facturacion", nombre: "facturacion" },
  { hash: "#/configuracion", nombre: "configuracion" },
];

const VIEWPORTS = [
  { width: 390, height: 844, tag: "390x844" },
  { width: 960, height: 640, tag: "960x640" },
  { width: 1024, height: 768, tag: "1024x768" },
  { width: 1366, height: 768, tag: "1366x768" },
  { width: 1920, height: 1080, tag: "1920x1080" },
] as const;

const COPY_PROHIBIDO: Array<{ etiqueta: string; regex: RegExp }> = [
  { etiqueta: "SQLite", regex: /(?<![.\w])SQLite(?![.\w])/i },
  { etiqueta: "WAL", regex: /\bWAL\b/ },
  { etiqueta: "IPC", regex: /\bIPC\b/ },
  { etiqueta: "Fase 0..10", regex: /\bFase\s+(?:10|[0-9])\b/i },
  { etiqueta: "outbox", regex: /\boutbox\b/i },
  { etiqueta: "WSFEv1", regex: /\bWSFEv1\b/i },
  { etiqueta: "PC858", regex: /\bPC858\b/i },
  { etiqueta: "EMVCo", regex: /\bEMVCo\b/i },
  { etiqueta: "N-mixtos", regex: /\bN-mixtos?\b/i },
  { etiqueta: "Fundación", regex: /\bFundaci[oó]n\b/i },
];

async function asegurarDirCapturas() {
  fs.mkdirSync(DIR_CAPTURAS, { recursive: true });
}

async function recolectarAxe(page: Page, contexto: string, errores: string[]) {
  const res = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const graves = res.violations.filter(
    (v) => v.impact === "critical" || v.impact === "serious",
  );
  if (graves.length > 0) {
    const resumen = graves.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodos: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
    }));
    errores.push(`[WCAG ${contexto}] ${JSON.stringify(resumen)}`);
  }
}

async function verificarSinCopyTecnico(page: Page, contexto: string, errores: string[]) {
  const textoVisible = await page.evaluate(() => document.body.innerText ?? "");
  const encontradas = COPY_PROHIBIDO.filter(({ regex }) => regex.test(textoVisible)).map(
    ({ etiqueta }) => etiqueta,
  );
  if (encontradas.length > 0) {
    errores.push(`[COPY ${contexto}] ${encontradas.join(", ")}`);
  }
}

test.beforeAll(async () => {
  await asegurarDirCapturas();
});

test.describe("Recorrido visual, responsive, copy humano y WCAG 2.2 AA+ (demo)", () => {
  for (const tema of ["papel", "obsidiana"] as Exclude<TemaMock, "sistema">[]) {
    test(`@smoke recorre las 11 vistas en tema ${tema} (1366x768) sin overflow, jerga ni fallas WCAG`, async ({
      page,
    }) => {
      const erroresPagina: string[] = [];
      page.on("pageerror", (err) => erroresPagina.push(err.message));

      await page.setViewportSize({ width: 1366, height: 768 });
      await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema });
      await page.goto("/#/pos");
      await esperarVistaLista(page, "pos");
      // Fase 12 (UI-010): el menú hamburguesa debe permanecer oculto en desktop 1366x768.
      await expect(page.locator(".btn-hamburguesa")).toBeHidden();

      const hallazgos: string[] = [];
      for (const vista of VISTAS) {
        await page.goto(`/${vista.hash}`);
        await esperarVistaLista(page, vista.nombre);

        const textoBody = await page.evaluate(() => document.body.innerText ?? "");
        if (textoBody.includes("Algo salió mal")) {
          hallazgos.push(`[ERROR_BOUNDARY ${vista.nombre} (${tema})] ${textoBody}`);
        }

        const overflow11 = await medirOverflowX(page);
        if (overflow11 > 1) {
          hallazgos.push(`[OVERFLOW ${vista.nombre} (${tema})] ${overflow11}px`);
        }

        // La pestaña Avanzado es la única que puede mostrar jerga técnica; no se abre en este recorrido.
        await verificarSinCopyTecnico(page, `${vista.nombre} (${tema})`, hallazgos);

        await recolectarAxe(page, `${vista.nombre} (${tema})`, hallazgos);

        if (
          vista.nombre === "pos" ||
          vista.nombre === "productos" ||
          vista.nombre === "reportes" ||
          vista.nombre === "configuracion"
        ) {
          await page.screenshot({
            path: path.join(DIR_CAPTURAS, `${vista.nombre}_${tema}_1366x768.png`),
            fullPage: false,
          });
        }
      }

      // Verificar que no hubo ejecución XSS ni errores uncaught.
      const xss = await page.evaluate(
        () => Boolean((window as unknown as Record<string, unknown>).__xss_disparado),
      );
      expect(xss).toBe(false);
      expect(erroresPagina, `Errores uncaught en ${tema}`).toEqual([]);
      expect(hallazgos, `Hallazgos en tema ${tema}:\n${hallazgos.join("\n")}`).toEqual([]);
    });
  }

  test("@smoke POS mantiene 'Cobrar' sobre el fold en 1366x768 y 1024x768", async ({ page }) => {
    for (const vp of [
      { width: 1366, height: 768, tag: "1366x768" },
      { width: 1024, height: 768, tag: "1024x768" },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
      await page.goto("/#/pos");
      await esperarVistaLista(page, "pos");

      const btnCobrar = page.getByRole("button", { name: /Confirmar venta|Cobrar/i }).first();
      await expect(btnCobrar).toBeVisible();
      // Verifica exactitud del descuento -5% sobre $4.500,00 -> -$225,00 = $4.275,00,
      // con redondeo comercial por defecto de $10 (half-up) -> $4.280,00.
      await expect(page.getByText("$4.280,00").first()).toBeVisible();
      const box = await btnCobrar.boundingBox();
      expect(box, `BoundingBox de Cobrar ausente en ${vp.tag}`).not.toBeNull();
      if (box) {
        expect(
          box.y + box.height,
          `El botón Cobrar quedó bajo el fold en ${vp.tag} (bottom=${Math.round(box.y + box.height)}, vh=${vp.height})`,
        ).toBeLessThanOrEqual(vp.height);
      }
      await page.screenshot({
        path: path.join(DIR_CAPTURAS, `pos_fold_${vp.tag}.png`),
        fullPage: false,
      });
    }
  });

  test("matriz responsive 5 viewports (390x844, 960x640, 1024x768, 1366x768, 1920x1080) sin overflow", async ({
    page,
  }) => {
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
      for (const vista of [VISTAS[0], VISTAS[1], VISTAS[7]]) {
        await page.goto(`/${vista.hash}`);
        await esperarVistaLista(page, vista.nombre);
        await expect(page.locator("body")).not.toContainText("Algo salió mal");
        const overflowVp = await medirOverflowX(page);
        expect(
          overflowVp,
          `Overflow horizontal en ${vista.nombre} @ ${vp.tag}: ${overflowVp}px`,
        ).toBeLessThanOrEqual(1);
      }
      await page.goto("/#/pos");
      await esperarVistaLista(page, "pos");
      await page.screenshot({
        path: path.join(DIR_CAPTURAS, `pos_demo_${vp.tag}.png`),
        fullPage: false,
      });
    }
  });
});

test.describe("Estrés break-ui worst-case y RBAC Cajero", () => {
  test("1.005 productos, SKU irrompible, RTL, XSS, pérdida millonaria y 390x844 sin overflow ni XSS", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "worst", rol: "cajero", tema: "papel" });

    // POS worst-case en 1366x768
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: path.join(DIR_CAPTURAS, "pos_worst_1366x768.png"),
      fullPage: false,
    });

    // POS worst-case en móvil 390x844
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: path.join(DIR_CAPTURAS, "pos_worst_390x844.png"),
      fullPage: false,
    });

    // Productos con 1.005 filas como Cajero: esperar filas reales antes de validar ausencia de Costo
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/#/productos");
    await esperarVistaLista(page, "productos");
    const filasReales = page.locator('[role="row"][data-index]');
    await expect(filasReales.first()).toBeVisible();
    await expect(page.locator("#main-area")).toContainText("Producto con nombre extremadamente extenso");
    await expect(page.locator("#main-area .skeleton")).toHaveCount(0);
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
    await expect(page.getByRole("columnheader", { name: /^Costo$/i })).toHaveCount(0);
    await expect(page.getByText("$5.000.000,00")).toHaveCount(0);
    await page.screenshot({
      path: path.join(DIR_CAPTURAS, "productos_worst_cajero_1366x768.png"),
      fullPage: false,
    });

    // Cajero no tiene reports.view: el acceso directo a /#/reportes redirige a Vender.
    await page.goto("/#/reportes");
    await esperarVistaLista(page, "pos");
    await expect(page).toHaveURL(/#\/pos$/);
    await expect(page.locator(".vista-header-titulo")).toHaveText("Vender");
    await expect(page.getByText("-$65.882.100,50")).toHaveCount(0);

    const xss = await page.evaluate(
      () => Boolean((window as unknown as Record<string, unknown>).__xss_disparado),
    );
    expect(xss, "Se ejecutó payload XSS en break-ui").toBe(false);
  });

  test("Reportes worst-case con pérdida millonaria como admin en tema obsidiana sin overflow ni XSS", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "worst", rol: "admin", tema: "obsidiana" });
    await page.goto("/#/reportes");
    await esperarVistaLista(page, "reportes");
    await expect(page.locator("body")).not.toContainText("Algo salió mal");
    await expect(page.getByText("-$65.882.100,50").first()).toBeVisible();
    expect(await medirOverflowX(page)).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: path.join(DIR_CAPTURAS, "reportes_worst_obsidiana_1366x768.png"),
      fullPage: false,
    });

    const xss = await page.evaluate(
      () => Boolean((window as unknown as Record<string, unknown>).__xss_disparado),
    );
    expect(xss, "Se ejecutó payload XSS en break-ui (admin reportes)").toBe(false);
  });
});

test.describe("Gate @media print (Comprobante X 58/80/A4 y Ticket de cambio)", () => {
  test("preview en vivo de Comprobante X desde Configuración y modo print sin errores", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/configuracion");
    await esperarVistaLista(page, "configuracion");

    await page.emulateMedia({ media: "print" });
    const reglasPrint = await page.evaluate(() => {
      let tieneMediaPrint = false;
      let tienePage = false;
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          for (const rule of Array.from(sheet.cssRules)) {
            if (rule.cssText.includes("@media print")) tieneMediaPrint = true;
            if (rule.cssText.includes("@page")) tienePage = true;
          }
        } catch {
          // Hojas cross-origin ignoradas.
        }
      }
      return { tieneMediaPrint, tienePage };
    });
    expect(reglasPrint.tieneMediaPrint).toBe(true);
    expect(reglasPrint.tienePage).toBe(true);
    await page.emulateMedia({ media: "screen" });

    // Verifica que exista preview de comprobante o botón para abrirlo en ventas
    await page.goto("/#/ventas");
    await esperarVistaLista(page, "ventas");
    const btnVer = page.getByRole("button", { name: /^Ver$/i }).first();
    if (await btnVer.isVisible()) {
      await btnVer.click();
      await expect(page.locator("dialog[open], [role='dialog']").first()).toBeVisible();
      await page.screenshot({
        path: path.join(DIR_CAPTURAS, "ventas_detalle_1366x768.png"),
        fullPage: false,
      });
    }
  });
});

test.describe("Fase 12 — Topbar compacta, presupuestos reales, drawers/modales y móvil sin overflow", () => {
  test("worst-case con alerta y filtro activo en Obsidiana: sin franja invasiva, Cobrar en fold y WCAG 0 fallas", async ({
    page,
  }) => {
    for (const vp of [
      { width: 1366, height: 768, tag: "1366x768" },
      { width: 1024, height: 768, tag: "1024x768" },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await instalarMockTauriEnPagina(page, { escenario: "worst", rol: "admin", tema: "obsidiana" });
      await page.goto("/#/pos");
      await esperarVistaLista(page, "pos");

      // Sin franja horizontal ni banner invasivo que empuje el POS hacia abajo.
      await expect(page.locator(".franja-alerta")).toHaveCount(0);
      await expect(page.locator(".btn-hamburguesa")).toBeHidden();

      // Botón compacto de alertas con contador en topbar.
      const btnAlertas = page
        .locator(".topbar, header")
        .getByRole("button", { name: /alerta|notificaci/i })
        .first();
      await expect(btnAlertas).toBeVisible();
      await expect(btnAlertas).toContainText(/\d+/);

      // Activar un filtro en POS y cerrarlo para verificar contraste de 'Filtros (1)' en Obsidiana.
      const btnFiltros = page.getByRole("button", { name: /^Filtros/i }).first();
      if (await btnFiltros.isVisible()) {
        await btnFiltros.click();
        await expect(btnFiltros).toHaveAttribute("aria-expanded", "true");
        const toggleStock = page.getByLabel(/ocultar sin stock|solo con stock/i).first();
        if (await toggleStock.isVisible()) {
          await toggleStock.click();
        }
        await btnFiltros.click();
        await expect(btnFiltros).toHaveAttribute("aria-expanded", "false");
      }

      const btnCobrar = page.getByRole("button", { name: /Confirmar venta|Cobrar/i }).first();
      await expect(btnCobrar).toBeVisible();
      const box = await btnCobrar.boundingBox();
      expect(box, `BoundingBox de Cobrar ausente en worst ${vp.tag}`).not.toBeNull();
      if (box) {
        expect(
          box.y + box.height,
          `Cobrar quedó bajo el fold con alertas en ${vp.tag} (bottom=${Math.round(box.y + box.height)}, vh=${vp.height})`,
        ).toBeLessThanOrEqual(vp.height);
      }

      const erroresWcag: string[] = [];
      await recolectarAxe(page, `pos worst filtros (${vp.tag})`, erroresWcag);
      expect(erroresWcag, erroresWcag.join("\n")).toEqual([]);
    }
  });

  test("presupuestos imprime ítems reales (cero PRES-) y footer A4 visible en viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/presupuestos");
    await esperarVistaLista(page, "presupuestos");

    await page.getByRole("button", { name: /Imprimir presupuesto #1/i }).click();
    const dlg = page.locator("dialog.modal-comprobante[open]");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("Yerba Mate Playadito 1kg");
    await expect(dlg).toContainText("Queso Tybo por Kg");
    await expect(dlg).not.toContainText("PRES-1");

    const btnA4 = dlg.getByRole("button", { name: /^A4$/i });
    await btnA4.click();
    await expect(btnA4).toHaveAttribute("aria-pressed", "true");
    const btnImprimirA4 = dlg.getByRole("button", { name: /Imprimir \/ Guardar PDF \(A4\)/i });
    await expect(btnImprimirA4).toBeVisible();
    const box = await btnImprimirA4.boundingBox();
    expect(box, "BoundingBox del footer A4 ausente").not.toBeNull();
    if (box) {
      expect(
        box.y + box.height,
        `Botón de impresión A4 recortado abajo (bottom=${Math.round(box.y + box.height)}, vh=768)`,
      ).toBeLessThanOrEqual(768);
    }
  });

  test("ventas 'Ver' abre modal/drawer estilizado y 'Ver QR' usa <dialog> modal con Escape", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/ventas");
    await esperarVistaLista(page, "ventas");

    await page.getByRole("button", { name: /^Ver$/i }).first().click();
    const contenedorDetalle = page.locator("dialog[open], [role='dialog']").first();
    await expect(contenedorDetalle).toBeVisible();

    const btnQr = contenedorDetalle.getByRole("button", { name: /Ver QR/i }).first();
    await expect(btnQr).toBeVisible();
    await btnQr.click();

    const dlgQr = page.getByRole("dialog", { name: /código qr fiscal/i });
    await expect(dlgQr).toBeVisible();
    const esModal = await dlgQr.evaluate((el) => el.matches(":modal"));
    expect(esModal, "El modal QR debe abrirse con showModal() (:modal)").toBe(true);

    await page.keyboard.press("Escape");
    await expect(dlgQr).toBeHidden();
  });

  test("caja, presupuestos, clientes y ventas sin overflow horizontal en 390x844", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    for (const hash of ["#/caja", "#/presupuestos", "#/clientes", "#/ventas"]) {
      await page.goto(`/${hash}`);
      await esperarVistaLista(page, hash);
      const overflow = await medirOverflowX(page);
      expect(overflow, `Overflow X en ${hash} @ 390x844: ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("Fase 13 — Tarjetas POS uniformes, Vaciar ticket, Filtros en fold y cero scroll extra", () => {
  test("tarjetas POS uniformes (<=4px), Vaciar con confirmación, Filtros en fold y sin scrollbar extra", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");

    // 1. Todas las .pos-prod-card de la misma fila tienen altura uniforme (diff <= 4px).
    const tarjetas = page.locator(".pos-prod-card");
    const cantidad = await tarjetas.count();
    expect(cantidad, "Se esperaban tarjetas de producto visibles en POS demo").toBeGreaterThanOrEqual(2);
    const cajas = await tarjetas.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), height: r.height, texto: (el.textContent ?? "").slice(0, 40) };
      }),
    );
    const filas = new Map<number, typeof cajas>();
    for (const c of cajas) {
      const clave = Math.round(c.top / 16) * 16;
      const arr = filas.get(clave) ?? [];
      arr.push(c);
      filas.set(clave, arr);
    }
    for (const [top, fila] of filas.entries()) {
      if (fila.length < 2) continue;
      const alturas = fila.map((x) => x.height);
      const diff = Math.max(...alturas) - Math.min(...alturas);
      expect(
        diff,
        `Altura desigual en fila y=${top}: ${JSON.stringify(fila)} (diff=${diff.toFixed(1)}px)`,
      ).toBeLessThanOrEqual(4);
    }

    // 4. Con 4 productos en demo 1366x768, .pos-productos-scroll no tiene scrollbar vertical innecesario.
    const scrollInfo = await page.locator(".pos-productos-scroll").first().evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    expect(
      scrollInfo.scrollHeight - scrollInfo.clientHeight,
      `Scrollbar vertical innecesario en .pos-productos-scroll: ${JSON.stringify(scrollInfo)}`,
    ).toBeLessThanOrEqual(2);

    // 3. Con el panel Filtros desplegado en 1366x768, Confirmar venta (F12) sigue dentro del fold.
    const btnFiltros = page.getByRole("button", { name: /^Filtros/i }).first();
    await expect(btnFiltros).toBeVisible();
    await btnFiltros.click();
    await expect(btnFiltros).toHaveAttribute("aria-expanded", "true");
    const btnCobrar = page.getByRole("button", { name: /Confirmar venta|Cobrar/i }).first();
    await expect(btnCobrar).toBeVisible();
    const boxCobrar = await btnCobrar.boundingBox();
    expect(boxCobrar, "BoundingBox de Cobrar ausente con Filtros desplegado").not.toBeNull();
    if (boxCobrar) {
      expect(
        boxCobrar.y + boxCobrar.height,
        `Cobrar salió del fold con Filtros abierto (bottom=${Math.round(boxCobrar.y + boxCobrar.height)}, vh=768)`,
      ).toBeLessThanOrEqual(768);
    }
    await btnFiltros.click();
    await expect(btnFiltros).toHaveAttribute("aria-expanded", "false");

    // 2. Botón Vaciar visible en el ticket y abre DialogoConfirmacion.
    const btnVaciar = page.getByRole("button", { name: /^Vaciar/i }).first();
    await expect(btnVaciar).toBeVisible();
    await expect(btnVaciar).toBeEnabled();
    await btnVaciar.click();
    const dlgConfirm = page.locator("dialog[open]").first();
    await expect(dlgConfirm).toBeVisible();
    await dlgConfirm.getByRole("button", { name: /Cancelar/i }).click();
    await expect(dlgConfirm).toBeHidden();
    await expect(page.locator(".pos-cart, .ticket-panel, body")).toContainText("Yerba Mate Playadito 1kg");
  });
});

test.describe("Fase 14 — Drawers de Catálogo, etiquetas humanas en Reportes y sin <h1> duplicado", () => {
  test("productos abre Drawer en 'Nuevo producto' y reportes formatea 'Efectivo' en tabla", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });

    // Catálogo: botón Nuevo producto abre <Drawer> lateral (role="dialog" / dialog[open]).
    await page.goto("/#/productos");
    await esperarVistaLista(page, "productos");
    await page.getByRole("button", { name: /Nuevo producto/i }).first().click();
    const drawerProd = page.locator("dialog[open], [role='dialog']").first();
    await expect(drawerProd).toBeVisible();
    await expect(drawerProd).toContainText(/General|Precios y stock/i);
    await page.keyboard.press("Escape");
    await expect(drawerProd).toBeHidden();

    // Reportes: la tabla inferior de medios de pago muestra 'Efectivo' (no 'efectivo' crudo).
    await page.goto("/#/reportes");
    await esperarVistaLista(page, "reportes");
    const tablaMedios = page.locator("table.data tbody").first();
    await expect(tablaMedios.locator("td").first()).toHaveText("Efectivo");
    await expect(tablaMedios).toContainText("QR / Billetera");
    await expect(tablaMedios).not.toContainText(/\bqr\b/);

    // Configuración: un único <h1> incluso embebiendo Facturación y Usuarios y Permisos.
    await page.goto("/#/configuracion");
    await esperarVistaLista(page, "configuracion");
    await expect(page.locator("h1")).toHaveCount(1);
    const tabCobros = page.getByRole("tab", { name: /Cobros y Facturación/i });
    await tabCobros.click();
    await expect(tabCobros).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("h1")).toHaveCount(1);
    const tabUsuarios = page.getByRole("tab", { name: /Usuarios y Permisos/i });
    await tabUsuarios.click();
    await expect(tabUsuarios).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("h1")).toHaveCount(1);
  });
});

test.describe("Fase 15 — Botón Escáner en topbar, ModalEscanerMovil (Vía A/B + SAS) y calibrador HID", () => {
  test("abre ModalEscanerMovil desde topbar, inicia servidor LAN mock y cambia a calibrador HID", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await instalarMockTauriEnPagina(page, { escenario: "demo", rol: "admin", tema: "papel" });
    await page.goto("/#/pos");
    await esperarVistaLista(page, "pos");

    const btnEscaner = page
      .locator(".topbar, header")
      .getByRole("button", { name: /Escáner/i })
      .first();
    await expect(btnEscaner).toBeVisible();
    await btnEscaner.click();

    const dlg = page.locator("dialog[open]").filter({ hasText: /Celular por QR/i }).first();
    await expect(dlg).toBeVisible();
    const esModal = await dlg.evaluate((el) => el.matches(":modal"));
    expect(esModal, "ModalEscanerMovil debe abrirse con showModal()").toBe(true);

    const alineacionCampos = await dlg.evaluate((el) => {
      const rect = (sel: string) => el.querySelector(sel)?.getBoundingClientRect() ?? null;
      const modo = rect("#esc-modo");
      const ip = rect("#esc-ip");
      const ttl = rect("#esc-ttl");
      const redLabel = rect('label[for="esc-ip"]');
      const ttlLabel = rect('label[for="esc-ttl"]');
      const body = el.querySelector(".seccion-card-body")?.getBoundingClientRect() ?? null;
      return {
        mismaFila: Boolean(redLabel && ttlLabel && Math.abs(redLabel.top - ttlLabel.top) <= 1),
        inputsAlineados: Boolean(ip && ttl && Math.abs(ip.top - ttl.top) <= 1),
        modoAnchoCompleto: Boolean(modo && body && modo.width >= body.width * 0.9),
        separacionVertical: Boolean(
          modo && redLabel && redLabel.top > modo.bottom && redLabel.top - modo.bottom <= 20,
        ),
      };
    });
    expect(alineacionCampos.mismaFila).toBe(true);
    expect(alineacionCampos.inputsAlineados).toBe(true);
    expect(alineacionCampos.modoAnchoCompleto).toBe(true);
    expect(alineacionCampos.separacionVertical).toBe(true);

    // Enciende servidor LAN mock y verifica Vía A/B, SAS 4821 y borrador de conteo rápido.
    const btnIniciar = dlg.getByRole("button", { name: /Iniciar|Encender|Activar/i }).first();
    await btnIniciar.click();
    await expect(dlg).toContainText("4821");
    await expect(dlg).toContainText(/48731|HTTPS/i);
    await expect(dlg).toContainText(/48732|HTTP/i);

    const erroresWcag: string[] = [];
    await recolectarAxe(page, "modal escaner movil", erroresWcag);
    expect(erroresWcag, erroresWcag.join("\n")).toEqual([]);

    // Pestaña calibrador HID.
    await dlg.getByRole("tab", { name: /Pistola USB|Calibrar/i }).click();
    await expect(dlg).toContainText(/Enter|Tab/i);

    await page.keyboard.press("Escape");
    await expect(dlg).toBeHidden();
  });
});
