import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Po zavření importu se sklad znovu načetl a naimportované díly zmizely, přestože stálo „Import dokončen“. */
test("naimportované díly se uloží a zůstanou na obrazovce", async ({ page }) => {
  const zapsane: string[] = [];
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/rest\/v1\/inventory_products/.test(r.url())) zapsane.push(r.postData() ?? "");
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.locator('[data-tour="inventory-import"]').click();
  const soubor = page.locator('input[type="file"][accept=".txt"]');
  await soubor.setInputFiles({
    name: "dily.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("PRODUKT: Zkušební displej\nSKU: ZK-1\nCENA: 2 500,50\nSKLAD: 3\n"),
  });
  await expect(page.getByText("Náhled importu")).toBeVisible();
  await soubor.locator("xpath=ancestor::div[2]").locator("button").last().click();
  await expect(page.getByText("Import dokončen")).toBeVisible({ timeout: 15_000 });
  expect(zapsane.join()).toContain("Zkušební displej");
  expect(zapsane.join()).toContain("2500.5");
  await page.waitForTimeout(1500);
  await expect(page.getByText("Zkušební displej").first()).toBeVisible();
});
