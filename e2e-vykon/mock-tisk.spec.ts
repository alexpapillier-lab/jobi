import { test, expect } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Vykreslení dokladu (jobidocs/core/render s přibaleným písmem) má vlastní
 * soubor JS – nestahuje se s přihlašovací obrazovkou, až po přihlášení
 * v klidu, nejpozději při prvním tisku. Tisk ze seznamu musí fungovat stejně
 * jako dřív, i když se soubor předem stáhnout nestihl.
 */
test("tisk ze seznamu: vykreslení se stáhne zvlášť a doklad se sestaví", async ({ page }) => {
  const vykresleni: number[] = [];
  const start = Date.now();
  let zdrzet = true;
  // Přednačtení v klidu se zdrží, ať tisk prokazatelně čeká na soubor sám.
  await page.route(/\/static\/render-.*\.js/, async (r) => {
    vykresleni.push(Date.now() - start);
    if (zdrzet) await new Promise((res) => setTimeout(res, 4_000));
    await r.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ orders: { displayMode: "list", pageSize: 50 } }));
  });
  await pripojBackend(page, vytvorData(300), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().waitFor();
  await page.waitForTimeout(500);
  expect(vykresleni, "přihlašovací obrazovka vykreslení dokladů nestahuje").toEqual([]);
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  const seznam = page.locator('[data-tour="orders-list"]');
  await seznam.locator("text=/^ZK\\d{6}$/").first().waitFor();
  const kod = (await seznam.locator("text=/^ZK\\d{6}$/").first().textContent())!.trim();

  await seznam.locator("[data-quick-print-trigger-id]").first().click();
  await page.getByText("Zakázkový list", { exact: true }).first().click();
  const ram = page.locator('iframe[title="Tiskový náhled"]');
  await expect(ram).toHaveCount(1, { timeout: 15_000 });
  const html = (await ram.getAttribute("srcdoc")) ?? "";
  expect(html, "doklad nese kód zakázky").toContain(kod);
  expect(html.length, "doklad je vykreslený celý").toBeGreaterThan(5_000);
  expect(vykresleni.length, "vykreslení se stáhlo jednou").toBe(1);
  zdrzet = false;
});
