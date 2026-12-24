import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Po návratu spojení se stránky načtou samy; hláška nesmí viset, dokud někdo neklikne. */
const STRANKY = [
  { page: "customers", hlaska: "Zákazníky se nepodařilo načíst" },
  { page: "calendar", hlaska: "Kalendář se nenačetl" },
  { page: "statistics", hlaska: "Statistiky se nepodařilo načíst" },
  { page: "devices", hlaska: "Ceník se nepodařilo načíst" },
];

for (const { page: stranka, hlaska } of STRANKY) {
  test(`Po výpadku se načte sama: ${stranka}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
    await page.goto("/");
    await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
    await page.locator('input[type="password"]').first().fill("x");
    await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
    await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

    let vypadek = true;
    await page.route(/\/rest\/v1\/|\/functions\/v1\//, (r) => {
      if (!vypadek || r.request().method() === "OPTIONS") return r.fallback();
      return r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "vypadek", details: null, hint: null }) });
    });
    await page.evaluate((p) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: p } })), stranka);
    const chyba = page.getByText(hlaska).first();
    await expect(chyba).toBeVisible({ timeout: 15_000 });
    vypadek = false;
    await expect(chyba).toBeHidden({ timeout: 25_000 });
    await page.waitForTimeout(500);
    await expect(chyba).toBeHidden();
  });
}
