import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Výpadek při hledání není „nic nenalezeno“: obsluha by založila zákazníka podruhé. */
async function prihlas(page: Page) {
  await pripojBackend(page, vytvorData(30), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').first().waitFor({ timeout: 20_000 });
}
const vypadek = (page: Page, stav: { je: boolean }) => page.route(/\/rest\/v1\/customers\?/, (route) => (stav.je && route.request().url().includes("or=")
  ? route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ message: "service unavailable" }) })
  : route.fallback()));

test("nová zakázka: našeptávač zákazníka ohlásí výpadek a po obnovení zase hledá", async ({ page }) => {
  await prihlas(page);
  const stav = { je: true };
  await vypadek(page, stav);
  await page.getByRole("button", { name: /Nová zakázka/ }).first().click();
  const pole = page.getByRole("combobox", { name: /jméno|zákazník/i }).first();
  await pole.fill("Nov");
  const hlaska = page.getByText("Zákazníky se teď nepodařilo prohledat.");
  await expect(hlaska).toBeVisible();
  stav.je = false;
  await pole.fill("Nová");
  await expect(hlaska).toBeHidden();
});

test("rychlé hledání: výpadek se ohlásí", async ({ page }) => {
  await prihlas(page);
  await vypadek(page, { je: true });
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: "Hledat nebo skočit" }).fill("Novák");
  await expect(page.getByText("Zakázky a zákazníky se teď nepodařilo prohledat.")).toBeVisible();
});
