import { test, expect, type Page } from "@playwright/test";

/**
 * Doklad delší než jeden list (faktura s desítkami položek).
 *
 * Jednostránkové doklady tuhle díru neodhalí: okraje papíru dřív držela jen
 * výplň první strany, takže druhý list začínal i končil u hrany papíru
 * a číslo strany hlásilo „1 / 2“ na druhém listu. Test dělá skutečné PDF
 * stejným způsobem jako JobiDocs (Chromium, velikost papíru z CSS).
 */

/** HTML dokladu z jádra – jádro se načte v prohlížeči přes dev server. */
async function htmlDokladu(page: Page, typ: string, polozek: number): Promise<string> {
  await page.goto("/e2e/dokumenty/nahled.html");
  return page.evaluate(async ({ typ, polozek }) => {
    // @ts-expect-error – modul servíruje Vite, pro tsc cesta neexistuje
    const { renderDocument, defaultTemplate, sampleData, DEFAULT_BRAND, DEFAULT_THEME } = await import("/jobidocs/core/index.ts");
    const data = sampleData(typ, polozek ? "long" : "short");
    if (polozek) data.items = Array.from({ length: polozek }, (_, i) => ({ name: `Položka číslo ${i + 1} – výměna dílu a práce`, qty: 1, unit: "ks", unitPrice: 100 + i, total: 100 + i }));
    return renderDocument({ template: defaultTemplate(typ), data, brand: DEFAULT_BRAND, theme: DEFAULT_THEME, options: { mode: "print" } }) as string;
  }, { typ, polozek });
}

/** Počet listů v PDF z Chromia (objekty stránek nejsou komprimované). */
function pocetListu(pdf: Buffer): number {
  return (pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length;
}

test("dlouhá faktura: okraje na každém listu a číslo strany sedí na PDF", async ({ page }) => {
  await page.setContent(await htmlDokladu(page, "faktura", 70));
  await page.waitForSelector('html[data-fit="done"]');

  // Číslo strany stojí na konci dokladu, tedy na posledním listu.
  const stran = Number(await page.locator("html").getAttribute("data-pages"));
  expect(stran).toBeGreaterThan(1);
  await expect(page.locator("[data-page-no]").first()).toHaveText(String(stran));
  await expect(page.locator("[data-page-total]").first()).toHaveText(String(stran));

  // Na obrazovce (náhled) drží okraj výplň strany…
  const obrazovka = await page.locator(".page[data-main]").evaluate((e) => getComputedStyle(e).paddingTop);
  expect(parseFloat(obrazovka)).toBeGreaterThan(20);

  // …při tisku ho drží papír (@page) a výplň je nulová.
  await page.emulateMedia({ media: "print" });
  const tisk = await page.locator(".page[data-main]").evaluate((e) => getComputedStyle(e).paddingTop);
  expect(tisk).toBe("0px");

  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" } });
  expect(pocetListu(pdf), "spočítané strany musí odpovídat skutečnému PDF").toBe(stran);
});

test("jednostránkové doklady zůstávají na jednom listu", async ({ page }) => {
  for (const typ of ["zakazkovy_list", "zarucni_list", "faktura", "smlouva_zapujcka"] as const) {
    await page.setContent(await htmlDokladu(page, typ, 0));
    await page.waitForSelector('html[data-fit="done"]');
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    expect(pocetListu(pdf), typ).toBe(1);
  }
});
