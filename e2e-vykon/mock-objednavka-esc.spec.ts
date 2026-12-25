import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Detail objednávky dílů se ukládá průběžně; zavření klávesou Esc nesmí zahodit poslední pole. */
const id = (n: number) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("Esc v detailu objednávky uloží rozepsanou poznámku", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = String(data.services[0].id);
  const spolecne = { service_id, created_at: "2026-12-01T09:00:00Z", updated_at: "2026-12-01T09:00:00Z" };
  data.inventory_warehouses = [{ id: id(1), name: "Hlavní", is_default: true, order_index: 0, branch_id: null, ...spolecne }];
  data.inventory_product_categories = [];
  data.inventory_suppliers = [];
  data.inventory_products = [{ id: id(2), name: "Kabel USB-C", sku: "KAB-1", model_ids: [], price: 90, stock: 3, order_index: 0, ...spolecne }];
  data.inventory_purchase_orders = [{ id: id(3), supplier_id: null, number: "OBJ-2026-0007", status: "draft", note: null, ordered_at: null, expected_at: null, received_at: null, ...spolecne }];
  data.inventory_purchase_order_items = [{ id: id(4), order_id: id(3), product_id: id(2), ticket_id: null, qty: 1, unit_price: 50, received_qty: 0, ...spolecne }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: unknown[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("inventory_purchase_orders")) zapisy.push(r.postDataJSON());
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.locator('[data-tour="inventory-zalozka-objednavky"]').click();
  await page.getByText("OBJ-2026-0007").first().click();
  const okno = page.getByRole("dialog");
  await okno.locator("textarea").fill("Dodat do pátku");
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();
  await expect.poll(() => JSON.stringify(zapisy)).toContain("Dodat do pátku");
});
