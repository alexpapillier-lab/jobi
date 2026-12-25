import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Obnovení stránky v okamžiku, kdy databáze „+1 ks“ zapsala, ale odpověď už
 * nedorazila. Do 25. 12. 2026 se kus po načtení přičetl podruhé.
 */
const SKLAD = "aaaaaaaa-0000-4000-8000-000000000001";
const DIL = "aaaaaaaa-0000-4000-8000-000000000002";

const naSklad = async (page: Page) => {
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
};

test("kus přidaný těsně před obnovením stránky se započítá jednou", async ({ page }) => {
  const data = vytvorData(20) as Record<string, unknown[]>;
  const sid = (data.services[0] as { id: string }).id;
  data.inventory_warehouses = [{ id: SKLAD, service_id: sid, name: "Hlavní", is_default: true, order_index: 0, branch_id: null, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_product_categories = [];
  data.inventory_products = [{ id: DIL, service_id: sid, name: "Zkušební díl", model_ids: [], price: 249, stock: 5, order_index: 0, created_at: "2026-01-01T00:00:00Z" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });

  let kusu = 5;
  let ztratit = true;
  const zapisy: number[] = [];
  await page.route("**/rest/v1/inventory_stock*", async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "content-range": "0-0/1" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: cors });
    if (r.request().method() === "POST") {
      const radky = r.request().postDataJSON() as { quantity: number }[];
      kusu = radky[0].quantity;
      zapisy.push(kusu);
      if (ztratit) return; // zapsáno, odpověď nepřijde
      return r.fulfill({ status: 201, headers: cors, contentType: "application/json", body: "[]" });
    }
    return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify([{ product_id: DIL, warehouse_id: SKLAD, service_id: sid, quantity: kusu }]) });
  });

  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await naSklad(page);
  const radek = page.locator('[data-dil="Zkušební díl"]');
  await expect(radek).toContainText("5 ks");
  await radek.click();
  await page.getByRole("button", { name: "Přidat kus" }).first().click();
  await expect.poll(() => zapisy).toEqual([6]);

  ztratit = false;
  await page.reload();
  await naSklad(page);
  await expect(radek).toContainText("6 ks", { timeout: 20_000 });
  await page.waitForTimeout(2500);
  await expect(radek).toContainText("6 ks");
  expect(kusu).toBe(6);
});
