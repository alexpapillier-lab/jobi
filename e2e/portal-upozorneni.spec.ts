import { test, expect, type Page } from "@playwright/test";
import { prihlasSe } from "./pomocnici";

/**
 * Nastavení → Zákaznický portál → Upozornění na rozhodnutí zákazníka.
 * E-mail je volitelný (výchozí vypnuto), adresa jen jedna platná a nastavení
 * vydrží znovunačtení. Samotné odeslání e-mailu a výběr událostí hlídá
 * vitest (src/lib/portalUpozorneni.test.ts) – v E2E se nic neposílá.
 */
async function otevriPortal(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("upozornění");
  await page.getByRole("button", { name: /Zákaznický portál/ }).first().click();
  await hledani.fill("");
  await expect(page.locator('[data-sekce="portal-upozorneni"][data-config-nacteno="1"]')).toBeVisible({ timeout: 20_000 });
}

test("e-mail o rozhodnutí zákazníka jde zapnout, adresa se ověří a nastavení vydrží", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  await otevriPortal(page);

  const karta = page.locator('[data-sekce="portal-upozorneni"]');
  const prepinac = karta.getByLabel("Posílat upozornění e-mailem");
  if (await prepinac.isChecked()) {
    await prepinac.click(); // z předchozího běhu – začít od výchozího stavu
    await expect(prepinac).not.toBeChecked();
  }
  await expect(karta.getByLabel("E-mail pro upozornění")).toHaveCount(0);

  await prepinac.click();
  await expect(prepinac).toBeChecked();
  const adresa = karta.getByLabel("E-mail pro upozornění");
  await expect(adresa).toBeVisible();

  // Víc adres (nebo vložená hlavička) se neuloží.
  await adresa.fill("a@servis.test, b@servis.test");
  await adresa.blur();
  await expect(karta.getByText("Zadejte jednu platnou e-mailovou adresu.")).toBeVisible();

  await adresa.fill("dilna@servis.test");
  await adresa.blur();
  await expect(karta.getByText(/Uloženo/i).first()).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await otevriPortal(page);
  const poReloadu = page.locator('[data-sekce="portal-upozorneni"]');
  await expect(poReloadu.getByLabel("Posílat upozornění e-mailem")).toBeChecked();
  await expect(poReloadu.getByLabel("E-mail pro upozornění")).toHaveValue("dilna@servis.test");

  // Uklidit: vypnout a vymazat adresu.
  await poReloadu.getByLabel("E-mail pro upozornění").fill("");
  await poReloadu.getByLabel("E-mail pro upozornění").blur();
  await page.waitForTimeout(1000);
  await poReloadu.getByLabel("Posílat upozornění e-mailem").click();
  await expect(poReloadu.getByLabel("Posílat upozornění e-mailem")).not.toBeChecked();
  await page.waitForTimeout(1500);
});
