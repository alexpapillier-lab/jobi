import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Potvrzení rezervace na termín, který už byl, upozorní dřív, než zákazníkovi odejde e-mail. */
test("potvrzení prošlé rezervace varuje, budoucí ne", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  const rez = (n: number, jmeno: string, posun: number) => ({
    id: `eeeeeeee-0000-4000-8000-00000000000${n}`, service_id: data.services[0].id, status: "new", customer_name: jmeno,
    customer_phone: "+420700000000", customer_email: `r${n}@example.test`, device_label: "iPhone 13", repair_name: "Výměna baterie",
    repair_id: null, repair_ids: null, model_name: null, price_estimate: 1490, duration_min: 90, note: null,
    preferred_at: new Date(Date.now() + posun).toISOString(), ticket_id: null, created_at: new Date(Date.now() - 3 * 864e5).toISOString(), oznameni: [], historie: [],
  });
  data.bookings = [rez(1, "Prošlá Rezervace", -864e5), rez(2, "Budoucí Rezervace", 2 * 864e5)];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));

  const panel = page.locator("[data-rezervace-panel]");
  await panel.waitFor();
  const hlava = panel.locator(".kl-pruh__hlava");
  if (await hlava.count() && (await hlava.getAttribute("aria-expanded")) === "false") await hlava.click();
  const okno = page.getByRole("dialog", { name: "Potvrdit rezervaci" });
  const varovani = okno.getByText("Tenhle termín už proběhl.");

  await panel.locator('[data-rezervace$="1"]').getByRole("button", { name: "Potvrdit" }).click();
  await expect(varovani).toBeVisible();
  await page.keyboard.press("Escape");
  await panel.locator('[data-rezervace$="2"]').getByRole("button", { name: "Potvrdit" }).click();
  await expect(okno).toBeVisible();
  await expect(varovani).toHaveCount(0);
});
