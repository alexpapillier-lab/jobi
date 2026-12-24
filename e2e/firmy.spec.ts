import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku } from "./pomocnici";

/**
 * Více firem (IČO) v servisu – migrace 20261203190000.
 *
 * Firma se přidá v Nastavení → Firmy (více IČO), pravidlo automatického
 * přiřazení (migrace 20270115100000) ji dá nové zakázce,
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

test("firma se přidá, pravidlo ji vybere u zakázky, jde změnit a smazat", async ({ page }) => {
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

    // Automatické přiřazení (migrace 20270115100000): pravidlo bez podmínek
    // → tahle firma, posunuté nahoru, ať platí první. Nezávisí na katalogu.
    const pravidla = page.locator('[data-tour="firmy-pravidla"]');
    await expect(pravidla).toBeVisible({ timeout: 20_000 });
    const nastavit = pravidla.getByRole("button", { name: "Nastavit pravidla" });
    // Karta se nejdřív načítá: počkat na jedno z tlačítek, teprve pak se rozhodovat.
    await expect(nastavit.or(pravidla.getByRole("button", { name: "Přidat pravidlo" })).first()).toBeVisible({ timeout: 20_000 });
    if (await nastavit.isVisible().catch(() => false)) await nastavit.click();
    else await pravidla.getByRole("button", { name: "Přidat pravidlo" }).click();
    await pravidla.getByLabel("Přiřazovat automaticky").check();
    await pravidla.getByTestId("pravidlo-firmy").last().getByLabel("Firma pravidla").selectOption({ label: `${nazev} – bez IČO` });
    const nase = pravidla.getByTestId("pravidlo-firmy").filter({ has: page.locator('select[aria-label="Firma pravidla"] option:checked', { hasText: nazev }) });
    for (let i = 0; i < 20; i++) {
      const nahoru = nase.first().getByRole("button", { name: "Posunout nahoru" });
      if (await nahoru.isDisabled()) break;
      await nahoru.click();
    }
    // Firma bez IČO: v pravidlech jde použít, ale nastavení na to výrazně upozorní.
    await expect(pravidla.getByTestId("firma-bez-ico")).toContainText(nazev);
    await pravidla.getByRole("button", { name: "Uložit pravidla" }).click();
    await expect(page.getByText("Pravidla uložena.").first()).toBeVisible({ timeout: 20_000 });

    // Obrat a limit DPH: řádek hlavní firmy i nové firmy (databázová funkce firmy_obrat).
    const obrat = page.locator('[data-tour="firmy-obrat"]');
    await expect(obrat.getByTestId("obrat-firmy").filter({ hasText: nazev })).toBeVisible({ timeout: 20_000 });
    await expect(obrat).not.toContainText("nepodařilo načíst");

    // Nová zakázka bez ručního výběru – firmu doplní pravidlo.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
    kodZakazky = await zalozZakazku(page, {
      zakaznik,
      zarizeni: "Dyson V15 (firmy)",
      // Detail zůstane otevřený – v jeho hlavičce se kontroluje firma.
      nechatOtevrene: true,
      predVytvorenim: async () => {
        await expect(page.getByLabel("Firma nové zakázky")).toHaveValue("__auto__");
        await expect(page.getByTestId("firma-podle-pravidel")).toContainText(nazev);
        await expect(page.getByTestId("firma-podle-pravidel")).toContainText("nemá IČO");
      },
    });

    // Detail: firmu určil server podle pravidla (volba „Podle pravidel: …“).
    const vyber = page.getByLabel("Firma zakázky").filter({ visible: true }).first();
    await expect(vyber).toBeVisible({ timeout: 20_000 });
    await expect(vyber).toHaveValue("__auto__");
    await expect(vyber.locator("option:checked")).toContainText(nazev);
    await expect(page.getByTestId("firma-bez-ico-detail").filter({ visible: true }).first()).toBeVisible();

    // Zpátky na hlavní firmu (potvrzení oknem prohlížeče).
    page.once("dialog", (d) => void d.accept());
    await vyber.selectOption({ value: "" });
    await expect(page.getByText(/Zakázka převedena na firmu/).first()).toBeVisible({ timeout: 20_000 });
    await expect(vyber).toHaveValue("");
  } finally {
    await otevriFirmy(page).catch(() => {});
    // Úklid pravidla s touto firmou (jiná pravidla testovacího servisu zůstanou).
    const pravidla = page.locator('[data-tour="firmy-pravidla"]');
    if (await pravidla.isVisible().catch(() => false)) {
      const nase = pravidla.getByTestId("pravidlo-firmy").filter({ has: page.locator('select[aria-label="Firma pravidla"] option:checked', { hasText: nazev }) });
      const pocet = await nase.count().catch(() => 0);
      for (let i = 0; i < pocet; i++) await nase.first().getByRole("button", { name: "Smazat pravidlo" }).click();
      if (pocet > 0) {
        await pravidla.getByRole("button", { name: "Uložit pravidla" }).click();
        await expect(page.getByText("Pravidla uložena.").first()).toBeVisible({ timeout: 20_000 }).catch(() => {});
      }
    }
    const radek = page.getByTestId("firma-radek").filter({ hasText: nazev });
    if ((await radek.count().catch(() => 0)) > 0) {
      await radek.getByRole("button", { name: "Smazat firmu" }).click();
      await page.getByRole("button", { name: "Smazat", exact: true }).last().click();
      await expect(radek).toHaveCount(0, { timeout: 20_000 });
    }
  }
  expect(kodZakazky).toBeTruthy();
});
