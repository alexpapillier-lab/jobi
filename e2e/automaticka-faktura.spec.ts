import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku, zavriDetail } from "./pomocnici";

/**
 * Automatická faktura při změně stavu zakázky (Nastavení → Fakturace a DPH
 * → Automatická faktura). Hlavní cesta:
 *  - zapnout (stav Dokončeno, režim „Připravit koncept“),
 *  - zakázka s hodinovou prací přejde do Dokončeno → server připraví koncept
 *    faktury a detail nabídne „Zkontrolovat a vystavit fakturu“,
 *  - návrat do Přijato a znovu Dokončeno druhou fakturu nevytvoří.
 *
 * Nastavení je společné pro celý testovací servis – test ho na konci vždy
 * vrátí na výchozí „vypnuto“, ať ostatní soubory fakturu nedostávají.
 */
test.describe.configure({ mode: "serial" });

const PREPINAC = "Vytvářet fakturu automaticky";

async function otevriNastaveni(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("automatická faktura");
  await page.getByRole("button", { name: /Fakturace a DPH/ }).first().click();
  await hledani.fill("");
  const prepinac = page.getByRole("switch", { name: PREPINAC });
  await expect(prepinac).toBeVisible({ timeout: 20_000 });
  return prepinac;
}

async function nastavAutomatickouFakturu(page: Page, zapnuto: boolean) {
  const prepinac = await otevriNastaveni(page);
  if ((await prepinac.isChecked()) !== zapnuto) {
    await prepinac.setChecked(zapnuto);
    await expect(page.getByText(zapnuto ? "Automatická faktura uložena" : "Automatická faktura vypnuta").first()).toBeVisible({ timeout: 15_000 });
  }
  if (zapnuto) {
    const stav = page.getByLabel("Stav, při kterém vznikne faktura");
    if ((await stav.inputValue()) !== "completed") {
      await stav.selectOption("completed");
      await expect(page.getByText("Automatická faktura uložena").first()).toBeVisible({ timeout: 15_000 });
    }
    await expect(page.getByLabel("Režim automatické faktury")).toHaveValue("koncept");
  }
  // Uloženo na serveru: po obnovení drží.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" }).or(page.getByPlaceholder("Hledat v nastavení…"))).toBeVisible({ timeout: 45_000 });
  const poObnoveni = await otevriNastaveni(page);
  if (zapnuto) await expect(poObnoveni).toBeChecked();
  else await expect(poObnoveni).not.toBeChecked();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
}

/**
 * Přepne stav v hlavičce otevřeného detailu. Kotvou je výběr stavu
 * (data-tour="detail-stav"), ne text tlačítka – ten se změnou stavu mění
 * a hledání předka „s tlačítkem Dokončeno“ by po přepnutí nic nenašlo.
 */
async function prepniStav(page: Page, z: string, na: string) {
  const stav = page.locator('[data-tour="detail-stav"]').filter({ visible: true }).first();
  await stav.getByRole("button", { name: new RegExp(z) }).first().click({ timeout: 30_000 });
  await page.getByRole("button", { name: na, exact: true }).first().click();
  await expect(stav.getByRole("button", { name: new RegExp(na) }).first()).toBeVisible({ timeout: 20_000 });
}

test("po vydání zakázky vznikne koncept faktury jen jednou", async ({ page }) => {
  test.setTimeout(240_000);
  await prihlasSe(page);
  const zakaznik = testovaciJmeno("E2E autofaktura");
  try {
    await nastavAutomatickouFakturu(page, true);

    await zalozZakazku(page, { zakaznik, zarizeni: "iPhone 12 (E2E autofaktura)", nechatOtevrene: true });
    await expect(page.getByText("Provedené opravy").first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Hodinová práce" }).first().click();
    await page.getByLabel("Popis práce").fill("Diagnostika (E2E autofaktura)");
    await page.getByLabel("Hodiny").fill("1.5");
    await page.getByLabel("Sazba (Kč/h)").fill("800");
    await page.getByRole("button", { name: "Přidat práci" }).click();
    await expect(page.getByText("1 200,00 Kč").first()).toBeVisible();
    // Zápis opravy musí být v databázi dřív, než se změní stav.
    await page.waitForTimeout(1500);

    await prepniStav(page, "Přijato", "Dokončeno");

    // Server připravil koncept: detail to řekne a tlačítko vede ke kontrole.
    await expect(page.locator('[data-auto-faktura="koncept"]').first()).toBeVisible({ timeout: 45_000 });
    const zkontrolovat = page.getByRole("button", { name: "Zkontrolovat a vystavit fakturu" }).first();
    await expect(zkontrolovat).toBeVisible({ timeout: 20_000 });
    const cislo = (((await page.locator('[data-auto-faktura="koncept"]').first().textContent()) ?? "").match(/FV\d{4}-\d{4}/) ?? [])[0];
    expect(cislo).toMatch(/^FV\d{4}-\d{4}$/);

    // Zpět a znovu do Dokončeno: druhá faktura nevznikne.
    await prepniStav(page, "Dokončeno", "Přijato");
    await prepniStav(page, "Přijato", "Dokončeno");
    await page.waitForTimeout(3000);
    await expect(page.getByRole("button", { name: "Zkontrolovat a vystavit fakturu" }).first()).toBeVisible();

    /* Koncept se z detailu otevře rovnou v editoru faktury (kontrola a
       vystavení) – položky jsou tam v polích formuláře, ne jako text. */
    await zkontrolovat.click();
    const faktury = page.locator('[data-tour="page-invoices"]');
    await expect(faktury.getByText(cislo!).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByPlaceholder("Název položky").first()).toHaveValue(/Diagnostika \(E2E autofaktura\)/, { timeout: 20_000 });
    await expect(faktury.getByText("1 200,00 Kč").first()).toBeVisible({ timeout: 20_000 });
    // Zpět do seznamu bez úprav – koncept zůstane, jak ho připravil server.
    await page.getByRole("button", { name: "Zpět na seznam faktur" }).click();

    // V seznamu faktur je pro zákazníka jediný doklad a lišta konceptů ke kontrole.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "invoices" } })));
    await expect(page.locator("[data-auto-faktury]").getByText(/čeká na kontrolu/).first()).toBeVisible({ timeout: 30_000 });
    await page.getByPlaceholder("Číslo, odběratel, IČO, VS nebo částka").fill(zakaznik);
    // Řádky seznamu (detail faktury vpravo nese číslo taky, proto ne getByText).
    await expect(faktury.locator("td.fa-cislo, button.fa-karta")).toHaveCount(1, { timeout: 20_000 });
  } finally {
    // Otevřený editor faktury by přechod do Nastavení zdržel – nejdřív zavřít.
    const zpet = page.getByRole("button", { name: "Zpět na seznam faktur" });
    if (await zpet.isVisible().catch(() => false)) await zpet.click().catch(() => undefined);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } }))).catch(() => undefined);
    await zavriDetail(page).catch(() => undefined);
    await nastavAutomatickouFakturu(page, false).catch(() => undefined);
  }
});
