import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Karta zákazníka po návratu ze zakázky ukazuje její nový stav (stránka zůstává na pozadí). */
test("návrat na kartu zákazníka načte zakázky znovu", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const zakaznik = data.customers[0];
  for (const t of data.tickets) t.customer_id = null;
  Object.assign(data.tickets[0], { customer_id: zakaznik.id, status: "received" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const prejdi = (kam: string, dalsi: object = {}) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), { page: kam, ...dalsi });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await prejdi("customers");
  await page.locator('[data-tour="page-customers"]').getByText(String(zakaznik.name), { exact: true }).first().click();
  const karta = page.locator(`[data-karta-zakaznika="${zakaznik.id}"]`);
  await expect(karta.locator(".zk-stitek--otevrena")).toHaveCount(1);

  await prejdi("orders");
  await expect(karta).toBeHidden();
  data.tickets[0].status = "issued"; // zakázku mezitím někdo dokončil
  await prejdi("customers");
  await expect(karta).toBeVisible();
  await expect(karta.locator(".zk-zakazka .zk-stitek--hotovo")).toHaveCount(1);
  await expect(karta.locator(".zk-stitek--otevrena")).toHaveCount(0);
});
