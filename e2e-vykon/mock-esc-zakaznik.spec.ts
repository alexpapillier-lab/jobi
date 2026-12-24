import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Formulář a sloučení zákazníků jsou v DOM i zavřené. Kartu zákazníka smí Esc
 * zavřít, jen když nad ní žádné okno není – zavřené okno se za otevřené nepočítá.
 */
test("Esc zavře kartu zákazníka, s otevřeným formulářem jen formulář", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "kalibr" } })));
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "customers" } })));

  await page.locator("[data-zakaznik-id]").first().click();
  const karta = page.locator("[data-panel-zaznamu]");
  await expect(karta).toBeVisible();

  const formular = page.locator("[data-upravy-zakaznika]");
  await karta.getByRole("button", { name: "Upravit", exact: true }).first().click();
  await expect(formular).toHaveAttribute("data-upravy-zakaznika", "otevreno");
  // Člověk nestiskne Esc ve stejné milisekundě, kdy se okno otevře; formulář se teprve plní.
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  await expect(formular).toHaveAttribute("data-upravy-zakaznika", "zavreno");
  await expect(karta).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(karta).toBeHidden();
});
