import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Nepovedený dotaz na roli není „nemá oprávnění“. Majiteli se po krátkém výpadku
 * musí položky jen pro správce objevit samy, bez obnovení stránky.
 */
test("Po výpadku se majiteli oprávnění vrátí sama", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "kalibr" } })));
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let vypadek = true;
  let selhalo = 0;
  await page.route(/\/rest\/v1\/service_memberships\?.*select=role(%2C|,)capabilities/, (r) => {
    if (!vypadek || r.request().method() === "OPTIONS") return r.fallback();
    selhalo++;
    return r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "vypadek" }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  const pred = selhalo;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));

  const predplatne = page.getByRole("button", { name: "Předplatné", exact: true }).first();
  // Nastavení si roli načítá samo – výpadek smí skončit, až když jeho dotaz selhal.
  await expect(page.locator(".settings-nav__skupina").first()).toBeVisible();
  await expect.poll(() => selhalo).toBeGreaterThan(pred);
  await page.waitForTimeout(300);
  await expect(predplatne).toBeHidden();
  vypadek = false;
  await expect(predplatne).toBeVisible({ timeout: 15_000 });
});
