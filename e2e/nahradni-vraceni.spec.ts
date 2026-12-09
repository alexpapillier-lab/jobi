import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, vidZakazku, zalozZakazku, zavriDetail } from "./pomocnici";

/**
 * Nastavení → Doplňkové služby → Náhradní zařízení → „Při vydání zakázky označit
 * náhradní zařízení jako vrácené“ (config.nahradni_vratit_pri_vydani).
 *
 * Zapnuté: vydání zakázky (stav Dokončeno) doplní u půjčeného zařízení datum
 * vrácení – zapisuje ho databáze (trigger trg_tickets_zapujcka_vraceni).
 * Vypnuté (výchozí): zařízení zůstane „U zákazníka“.
 *
 * Nastavení je společné pro celý testovací servis, takže ho test na konci
 * vždy vrátí na výchozí „vypnuto“.
 */
test.describe.configure({ mode: "serial" });

const PREPINAC = "Při vydání zakázky označit náhradní zařízení jako vrácené";
/** Souhrn karty zápůjčky: „… · vráceno 8. 12. 2026“. */
const VRACENO_DNE = /vráceno \d{1,2}\.\s?\d{1,2}\.\s?\d{4}/;

/**
 * Počká, až je seznam zakázek opravdu připravený: `orders-list` se vykreslí
 * až s načtenými stavy servisu i zakázkami. „+ Nová zakázka“ je vidět dřív
 * a zakázku založenou před načtením stavů aplikace odmítne hláškou
 * „Statusy se ještě načítají“ – po page.reload() na to test narážel
 * (run 48015434776). Po přihlášení to řeší networkidle v prihlasSe.
 */
async function pockejNaSeznam(page: Page) {
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await expect(page.locator('[data-tour="orders-list"]:visible').first()).toBeVisible({ timeout: 45_000 });
}

/** Otevře Nastavení → Náhradní zařízení a nastaví přepínač; ověří, že drží i po obnovení. */
async function nastavVraceniPriVydani(page: Page, zapnuto: boolean) {
  const otevriSekci = async () => {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
    const hledani = page.getByPlaceholder("Hledat v nastavení…");
    await expect(hledani).toBeVisible({ timeout: 20_000 });
    await hledani.fill("náhradní zařízení");
    await page.getByRole("button", { name: /Náhradní zařízení/ }).first().click();
    await hledani.fill("");
    // Dokud není config ze serveru, přepínač je zakázaný a nic by se neuložilo.
    await expect(page.locator('[data-config-nacteno="1"]').filter({ has: page.getByLabel(PREPINAC) })).toBeVisible({ timeout: 20_000 });
    return page.getByLabel(PREPINAC);
  };
  const prepinac = await otevriSekci();
  if ((await prepinac.isChecked()) !== zapnuto) {
    await prepinac.setChecked(zapnuto);
    await page.waitForTimeout(1500);
  }
  // Uloženo na server: po obnovení stránky drží.
  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  const poObnoveni = await otevriSekci();
  if (zapnuto) await expect(poObnoveni).toBeChecked();
  else await expect(poObnoveni).not.toBeChecked();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await pockejNaSeznam(page);
}

/** Založí zakázku, půjčí k ní náhradní zařízení a vydá ji (Dokončeno). Detail nechá otevřený. */
async function pujcAVydej(page: Page, zakaznik: string, nahradni: string) {
  const kod = await zalozZakazku(page, { zakaznik, zarizeni: "Pixel 7 (E2E vrácení)", nechatOtevrene: true });
  const karta = page.locator("#detail-zapujcka");
  await karta.getByRole("button", { name: "Půjčit náhradní zařízení" }).click({ timeout: 20_000 });
  await karta.getByPlaceholder("např. iPhone SE 2020, černý").fill(nahradni);
  await karta.getByRole("button", { name: "Uložit půjčení" }).click();
  await expect(karta).toContainText(nahradni, { timeout: 15_000 });
  await expect(karta.getByText("U zákazníka", { exact: true })).toBeVisible();
  // Zápis zápůjčky musí být v databázi dřív, než se změní stav.
  await page.waitForTimeout(1500);

  // Stav v hlavičce detailu → Dokončeno (koncový stav testovacího servisu).
  const hlavicka = page
    .getByText(new RegExp(`^${zakaznik} · `))
    .filter({ visible: true })
    .first()
    .locator("xpath=ancestor::*[.//button[contains(., 'Přijato')]][1]");
  await hlavicka.getByRole("button", { name: /Přijato/ }).first().click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Dokončeno", exact: true }).first().click();
  await expect(hlavicka.getByRole("button", { name: /Dokončeno/ }).first()).toBeVisible({ timeout: 20_000 });
  return { karta, kod };
}

/** Zavře detail a vrátí seznam na výchozí filtr „Aktivní“, ať ho další testy najdou jako obvykle. */
async function zpetNaAktivni(page: Page) {
  await zavriDetail(page);
  await page.getByRole("button", { name: /^Aktivní/ }).click();
}

/**
 * Po obnovení stránky znovu otevře detail zakázky a vrátí kartu zápůjčky.
 * Vydaná zakázka je v koncovém stavu – výchozí filtr „Aktivní“ ji neukáže,
 * proto se hledá pod „Dokončené“ (zpět přepne zpetNaAktivni).
 */
async function kartaPoObnoveni(page: Page, kod: string) {
  await zavriDetail(page);
  await page.reload();
  await pockejNaSeznam(page);
  await page.getByRole("button", { name: /^Dokončené/ }).click();
  await vidZakazku(page, kod).first().click({ timeout: 30_000 });
  const karta = page.locator("#detail-zapujcka");
  await expect(karta).toBeVisible({ timeout: 20_000 });
  return karta;
}

test("zapnuté nastavení: po vydání zakázky je náhradní zařízení vrácené", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  const zakaznik = testovaciJmeno("E2E vrácení zap");
  const nahradni = "Náhradní vrácení zap (E2E)";
  try {
    await nastavVraceniPriVydani(page, true);
    const { karta, kod } = await pujcAVydej(page, zakaznik, nahradni);
    // Detail ukáže vrácení hned po přepnutí, bez obnovení: štítek „Vráceno“,
    // datum vrácení a tlačítko „Vráceno“ (ruční vrácení) zmizí.
    await expect(karta.getByText("U zákazníka", { exact: true })).toHaveCount(0, { timeout: 20_000 });
    await expect(karta).toContainText(VRACENO_DNE);
    await expect(karta.getByRole("button", { name: "Vráceno", exact: true })).toHaveCount(0);
    // A je to v databázi: drží i po obnovení stránky.
    const poObnoveni = await kartaPoObnoveni(page, kod);
    await expect(poObnoveni).toContainText(nahradni);
    await expect(poObnoveni).toContainText(VRACENO_DNE, { timeout: 20_000 });
    await expect(poObnoveni.getByText("U zákazníka", { exact: true })).toHaveCount(0);
  } finally {
    await zpetNaAktivni(page).catch(() => undefined);
    await nastavVraceniPriVydani(page, false).catch(() => undefined);
  }
});

test("vypnuté nastavení (výchozí): po vydání zůstane náhradní zařízení u zákazníka", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  const zakaznik = testovaciJmeno("E2E vrácení vyp");
  const nahradni = "Náhradní vrácení vyp (E2E)";
  await nastavVraceniPriVydani(page, false);
  const { karta, kod } = await pujcAVydej(page, zakaznik, nahradni);
  await page.waitForTimeout(1500);
  await expect(karta.getByText("U zákazníka", { exact: true })).toBeVisible();
  try {
    const poObnoveni = await kartaPoObnoveni(page, kod);
    await expect(poObnoveni).toContainText(nahradni);
    await expect(poObnoveni.getByText("U zákazníka", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(poObnoveni).not.toContainText(VRACENO_DNE);
    // Ruční vrácení je dál k dispozici.
    await expect(poObnoveni.getByRole("button", { name: "Vráceno", exact: true })).toBeVisible();
  } finally {
    await zpetNaAktivni(page).catch(() => undefined);
  }
});
