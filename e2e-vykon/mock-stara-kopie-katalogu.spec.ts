import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Prohlížeč může mít ze staré verze uložený sklad a ceník bez určení servisu.
 * Prázdný servis otevřený na takovém počítači je nesmí dostat do databáze.
 */
test("stará kopie skladu a ceníku se nezapíše do prázdného servisu", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  for (const t of ["inventory_products", "inventory_product_categories", "device_brands", "device_categories", "device_models", "repairs"]) data[t] = [];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.addInitScript(() => {
    const vytvoreno = "2025-12-01T00:00:00Z";
    localStorage.setItem("jobsheet_inventory_v1", JSON.stringify({
      productCategories: [], warehouses: [],
      products: [{ id: "dddddddd-0000-4000-8000-000000000001", name: "Cizí díl", modelIds: [], stock: 5, price: 100, createdAt: vytvoreno }],
    }));
    localStorage.setItem("jobsheet_devices_v1", JSON.stringify({
      brands: [{ id: "dddddddd-0000-4000-8000-000000000002", name: "Cizí značka", createdAt: vytvoreno }], categories: [], models: [], repairs: [],
    }));
  });
  const zapisy: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && r.method() !== "OPTIONS" && /rest\/v1\/(inventory_|device_|repairs)/.test(r.url())) zapisy.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  for (const stranka of ["inventory", "devices"]) {
    await page.evaluate((p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })), stranka);
    await page.waitForTimeout(3_000);
  }
  expect(zapisy).toEqual([]);
  await expect(page.getByText(/Cizí (díl|značka)/)).toHaveCount(0);
});
