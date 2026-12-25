import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Esc zavře jen horní okno a rozepsaná úprava dílu se nezahodí bez zeptání. */
const id = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("úprava dílu přežije Esc v okně Nový dodavatel", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const service_id = String(data.services[0].id);
  data.inventory_warehouses = [{ id: id(1), service_id, name: "Hlavní", is_default: true, order_index: 0, branch_id: null, created_at: "2026-01-01T00:00:00Z" }];
  data.inventory_product_categories = [];
  data.inventory_suppliers = [];
  data.inventory_products = [{ id: id(2), service_id, name: "Kabel USB-C", sku: "KAB-1", model_ids: [], price: 90, stock: 3, order_index: 0, created_at: "2026-01-01T00:00:00Z" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.locator('[data-dil="Kabel USB-C"]').first().click();
  await page.locator(".sk-detail").getByRole("button", { name: /Upravit/ }).first().click();
  const uprava = page.getByRole("dialog", { name: "Upravit díl" });
  await uprava.getByLabel(/Název dílu/).fill("Kabel USB-C 2 m");
  const dodavatele = uprava.locator("select").filter({ has: page.locator("option", { hasText: "Nový dodavatel" }) });
  await dodavatele.selectOption({ index: (await dodavatele.locator("option").count()) - 1 });
  const dodavatel = page.getByRole("dialog", { name: "Nový dodavatel" });
  await expect(dodavatel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dodavatel).toBeHidden();
  await expect(uprava.getByLabel(/Název dílu/)).toHaveValue("Kabel USB-C 2 m");

  await page.keyboard.press("Escape");
  await expect(page.getByText("Zahodit rozepsané změny?")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(uprava.getByLabel(/Název dílu/)).toHaveValue("Kabel USB-C 2 m");
  await uprava.getByRole("button", { name: "Zavřít" }).click();
  await page.getByRole("button", { name: "Zahodit", exact: true }).click();
  await expect(uprava).toBeHidden();
});
