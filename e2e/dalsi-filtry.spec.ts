import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, vidZakazku, zalozZakazku } from "./pomocnici";

/**
 * Další filtry seznamu zakázek (Nastavení → Rozhraní → Filtry a stránkování
 * → Další filtry zakázek): filtr „Převzetí“ (je ve výchozí sadě) jde vypnout
 * a zapnout v nastavení, objeví se nad seznamem a „Poštou / zásilkou“ nechá
 * jen zakázky, které přišly poštou.
 */

/** Nastavení → Filtry a stránkování (přes hledání, viz nastaveni.spec.ts). */
async function otevriFiltryANastaveni(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("filtry a stránkování");
  await page.getByRole("button", { name: /Filtry a stránkování/ }).first().click();
  await hledani.fill("");
}

async function zpetNaZakazky(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 30_000 });
}

/** Ve formuláři nové zakázky vybere Způsob převzetí. */
async function zvolPrevzeti(page: Page, zpusob: string) {
  await page.getByText("Způsob převzetí", { exact: true }).locator("xpath=following-sibling::button[1]").click();
  await page.getByRole("listbox").getByText(zpusob, { exact: true }).click();
}

async function prepniFiltrPrevzeti(page: Page, zapnout: boolean) {
  await otevriFiltryANastaveni(page);
  const prepinac = page.getByRole("checkbox", { name: "Filtr Převzetí v přehledu zakázek" });
  await expect(prepinac).toBeVisible({ timeout: 20_000 });
  if ((await prepinac.isChecked()) !== zapnout) await prepinac.click();
  await expect(prepinac).toBeChecked({ checked: zapnout });
}

test("filtr Převzetí: zapnout v nastavení a vybrat zakázky poštou", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);

  const posta = await zalozZakazku(page, {
    zakaznik: testovaciJmeno("Filtr posta"),
    zarizeni: "Tablet",
    predVytvorenim: () => zvolPrevzeti(page, "Poštou"),
  });
  const osobne = await zalozZakazku(page, {
    zakaznik: testovaciJmeno("Filtr osobne"),
    zarizeni: "Tablet",
    predVytvorenim: () => zvolPrevzeti(page, "Osobně"),
  });

  // Bez zapnutí v nastavení filtr nad seznamem není.
  await prepniFiltrPrevzeti(page, false);
  await zpetNaZakazky(page);
  await expect(page.getByRole("combobox", { name: "Filtr: Převzetí" })).toHaveCount(0);

  await prepniFiltrPrevzeti(page, true);
  await zpetNaZakazky(page);
  const filtr = page.getByRole("combobox", { name: "Filtr: Převzetí" });
  await expect(filtr).toBeVisible({ timeout: 20_000 });

  await filtr.selectOption({ label: "Poštou / zásilkou" });
  await expect(vidZakazku(page, posta).first()).toBeVisible({ timeout: 20_000 });
  await expect(vidZakazku(page, osobne)).toHaveCount(0, { timeout: 20_000 });

  await filtr.selectOption({ label: "Osobně" });
  await expect(vidZakazku(page, osobne).first()).toBeVisible({ timeout: 20_000 });
  await expect(vidZakazku(page, posta)).toHaveCount(0, { timeout: 20_000 });

  // „Zrušit filtry“ vrátí obě.
  await page.getByRole("button", { name: "Zrušit filtry" }).click();
  await expect(filtr).toHaveValue("");
  await expect(vidZakazku(page, posta).first()).toBeVisible({ timeout: 20_000 });
  await expect(vidZakazku(page, osobne).first()).toBeVisible({ timeout: 20_000 });

  // Filtr Převzetí patří do výchozí sady – test končí zapnutý, ať další běhy
  // začínají od výchozího stavu.
  await page.waitForTimeout(1500);
});
