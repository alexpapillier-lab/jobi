import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Esc nebo klik vedle okna nesmí bez ptaní zahodit naskenovaný příjem zboží. */
const id = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("rozdělaný příjem skenem se nezahodí omylem", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = String(data.services[0].id);
  data.inventory_warehouses = [{ id: id(1), service_id, name: "Hlavní", is_default: true, order_index: 0, branch_id: null, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_product_categories = [];
  data.inventory_products = [{ id: id(2), service_id, name: "Kabel USB-C", sku: "KAB-1", model_ids: [], price: 90, stock: 3, order_index: 0, created_at: "2026-01-01T00:00:00Z" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.locator('[data-tour="inventory-restock"]').first().click();
  const okno = page.getByRole("dialog", { name: "Příjem zboží" });
  const pole = okno.locator('[data-tour="inventory-restock-sken"] input');
  await pole.fill("KAB-1");
  await pole.press("Enter");
  await expect(okno.getByRole("button", { name: "Přijmout 1 ks" })).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByText("Zahodit naskenovaný příjem?")).toBeVisible();
  await page.getByRole("button", { name: "Pokračovat v příjmu" }).click();
  await expect(okno.getByRole("button", { name: "Přijmout 1 ks" })).toBeVisible();

  await okno.getByRole("button", { name: "Zrušit" }).click();
  await page.getByRole("button", { name: "Zahodit", exact: true }).click();
  await expect(okno).toBeHidden();
});
