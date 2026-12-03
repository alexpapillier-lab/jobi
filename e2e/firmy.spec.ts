import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Více firem (IČO) v servisu – migrace 20261203190000.
 *
 * Firma se přidá v Nastavení → Firmy (více IČO), vybere se u nové zakázky,
 * v detailu jde změnit zpátky na hlavní firmu a nakonec se smaže. Úklid běží
 * i po pádu testu: firma s navázanou zakázkou smazat nejde, proto se zakázka
 * nejdřív vrátí hlavní firmě.
 */

async function otevriFirmy(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("více ičo");
  await page.getByRole("button", { name: /Firmy \(více IČO\)/ }).first().click({ timeout: 20_000 });
  await hledani.fill("");
  await expect(page.getByRole("button", { name: "Přidat firmu" })).toBeVisible({ timeout: 20_000 });
}

function nahodnyKod(): string {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return Array.from({ length: 3 }, () => a[Math.floor(Math.random() * a.length)]).join("");
}

test("firma se přidá, vybere u zakázky, změní a smaže", async ({ page }) => {
  test.setTimeout(240_000);
  const nazev = testovaciJmeno("E2E firma");
  const kod = nahodnyKod();
  const zakaznik = testovaciJmeno("Firma zákazník");
  let kodZakazky: string | null = null;

  await prihlasSe(page);
  await otevriFirmy(page);
  try {
    await page.getByRole("button", { name: "Přidat firmu" }).click();
    const formular = page.locator('[data-tour="firmy-formular"]');
    await formular.getByPlaceholder("Opravy Dyson s.r.o.").fill(nazev);
    await formular.getByPlaceholder("B", { exact: true }).fill(kod);
    await formular.getByPlaceholder("123456789/0100").fill("123456789/0100");
    await formular.getByRole("button", { name: "Uložit firmu" }).click();
    const radek = page.getByTestId("firma-radek").filter({ hasText: nazev });
    await expect(radek).toBeVisible({ timeout: 20_000 });
    await expect(radek).toContainText(`FV${kod}`);

    // Nová zakázka na tuto firmu.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
    kodZakazky = await zalozZakazku(page, {
      zakaznik,
      zarizeni: "Dyson V15 (firmy)",
      predVytvorenim: async () => {
        await page.getByLabel("Firma nové zakázky").selectOption({ label: nazev });
      },
    });

    // Detail: firma zakázky je ta vybraná.
    const vyber = page.getByLabel("Firma zakázky").filter({ visible: true }).first();
    await expect(vyber).toBeVisible({ timeout: 20_000 });
    await expect(vyber.locator("option:checked")).toHaveText(nazev);

    // Zpátky na hlavní firmu (potvrzení oknem prohlížeče).
    page.once("dialog", (d) => void d.accept());
    await vyber.selectOption({ value: "" });
    await expect(page.getByText(/Zakázka převedena na firmu/).first()).toBeVisible({ timeout: 20_000 });
    await expect(vyber).toHaveValue("");
  } finally {
    await otevriFirmy(page).catch(() => {});
    const radek = page.getByTestId("firma-radek").filter({ hasText: nazev });
    if ((await radek.count().catch(() => 0)) > 0) {
      await radek.getByRole("button", { name: "Smazat firmu" }).click();
      await page.getByRole("button", { name: "Smazat", exact: true }).last().click();
      await expect(radek).toHaveCount(0, { timeout: 20_000 });
    }
  }
  expect(kodZakazky).toBeTruthy();
});
