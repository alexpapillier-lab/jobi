import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Nabídka modelů je v portálu nad vším: kdo z pole odejde klávesou Tab, nesmí ji mít přes další obrazovku. */
test("nabídka zařízení se po odchodu z pole klávesou Tab zavře", async ({ page }) => {
  const data = vytvorData(20) as Record<string, Record<string, unknown>[]>;
  const servis = data.services[0].id;
  const kdy = "2026-01-01T00:00:00Z";
  data.device_brands = [{ id: "z1", service_id: servis, name: "Apple", created_at: kdy }];
  data.device_categories = [{ id: "k1", service_id: servis, brand_id: "z1", name: "iPhone", created_at: kdy, order_index: 0 }];
  data.device_models = [{ id: "m1", service_id: servis, category_id: "k1", name: "iPhone 13", created_at: kdy, order_index: 0 }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "Nová zakázka" }).first().click();
  const pole = page.getByPlaceholder("Název nebo typ zařízení…").last();
  await pole.click();
  const nabidka = page.locator('body > [role="listbox"]');
  await expect(nabidka).toBeVisible();
  // Výběr myší musí dál fungovat, i když pole při odchodu nabídku zavírá.
  await nabidka.getByRole("button").first().click();
  await expect(nabidka).toHaveCount(0);
  await expect(pole).not.toHaveValue("");
  await pole.fill("");
  await expect(nabidka).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(nabidka).toHaveCount(0);
});
