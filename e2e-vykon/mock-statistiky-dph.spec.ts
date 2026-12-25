import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Když se nenačte nastavení DPH, částky by byly potichu včetně daně. Radši hláška a nový pokus. */
test("Statistiky bez načteného DPH neukážou čísla a zkusí to znovu", async ({ page }) => {
  await pripojBackend(page, vytvorData(5) as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let vypadek = true;
  await page.route(/rest\/v1\/services\?.*prices_include_vat/, (r) => (!vypadek || r.request().method() === "OPTIONS" ? r.fallback()
    : r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "vypadek" }) })));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "statistics" } })));
  const chyba = page.getByText("Statistiky se nepodařilo načíst");
  await expect(chyba).toBeVisible({ timeout: 15_000 });
  vypadek = false;
  await expect(chyba).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('[data-tour="page-statistics"] .stats-skeleton')).toHaveCount(0);
});
