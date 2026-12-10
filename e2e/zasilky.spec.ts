import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, vidZakazku, zalozZakazku } from "./pomocnici";

/**
 * Zásilky mezi pobočkami.
 *
 * PROČ TENHLE TEST EXISTUJE
 * Zásilka přehazuje místo zakázky mezi pobočkami přes RPC a realtime; když
 * se rozbije, zařízení se „ztratí“ – aplikace neví, na které pobočce je.
 * Test jde celou cestou krabice: zapnout modul, založit zásilku z hlavní
 * pobočky do Brna, přidat zakázku napsaným číslem (tak pracuje čtečka
 * čárových kódů), vyplnit dopravce, odeslat, přepnout se na Brno, kde ji
 * ukazuje dlaždice „jede k nám“, odškrtat číslem a převzít. Nakonec odkaz
 * z detailu zakázky otevře rovnou tuhle zásilku.
 *
 * Modul je v seedu vypnutý; test ho zapne a na konci zase vypne, ať ostatní
 * testy ve stejné části běží nad stejným servisem jako dřív.
 */
test.describe.configure({ mode: "serial" });

const BRNO = "Brno – E2E";
const stav: { kod?: string; zasilka?: string } = {};

const jdiNa = (page: Page, detail: Record<string, string>) =>
  page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);

async function prepniModul(page: Page, zapnout: boolean): Promise<void> {
  await jdiNa(page, { page: "settings", subsection: "orders_zasilky" });
  const prepinac = page.getByRole("checkbox", { name: "Zapnout zásilky mezi pobočkami" });
  await expect(prepinac).toBeEnabled({ timeout: 20_000 });
  if ((await prepinac.isChecked()) !== zapnout) await prepinac.click();
  await expect(prepinac).toBeChecked({ checked: zapnout });
  if (!zapnout) return;
  // Položka v navigaci přibude přes realtime změnu nastavení; když nedorazí, pomůže znovunačtení.
  const polozka = page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name: "Zásilky" });
  try {
    await expect(polozka).toBeVisible({ timeout: 10_000 });
  } catch {
    await page.reload();
    await expect(polozka).toBeVisible({ timeout: 45_000 });
  }
}

async function prepniPobocku(page: Page, nazev: string): Promise<void> {
  await page.getByRole("group", { name: "Přepnout pobočku" }).getByRole("button", { name: nazev, exact: true }).click();
}

async function otevriZasilky(page: Page): Promise<void> {
  // Položka se v navigaci objeví, až se načte nastavení servisu (modul zapnutý).
  const polozka = page.getByRole("navigation", { name: "Hlavní navigace" }).getByRole("button", { name: "Zásilky" });
  await expect(polozka).toBeVisible({ timeout: 30_000 });
  await jdiNa(page, { page: "zasilky" });
  await expect(page.getByRole("button", { name: "+ Nová zásilka" })).toBeVisible({ timeout: 20_000 });
}

test("odeslání: nová zásilka, zakázka číslem, dopravce a odeslat", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  // Zakázka dřív než modul: po zapnutí se ukáže oznámení o nových průvodcích.
  stav.kod = await zalozZakazku(page, { zakaznik: testovaciJmeno("Zasilka"), zarizeni: "iPhone (zásilky)", popis: "Zakázka pro zásilku" });
  await prepniModul(page, true);

  await otevriZasilky(page);
  await page.getByRole("button", { name: "+ Nová zásilka" }).click();
  const dialog = page.getByRole("dialog", { name: "Nová zásilka" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Na pobočku" }).selectOption({ label: BRNO });
  await dialog.getByRole("button", { name: "Založit zásilku" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  // Otevřel se nový koncept; číslo zásilky z nadpisu detailu.
  const detail = page.locator('[data-tour="zasilky-detail"]');
  await expect(detail).toContainText(`→ ${BRNO}`, { timeout: 15_000 });
  stav.zasilka = ((await detail.innerText()).match(/Z-\d{4,}/) ?? [])[0];
  expect(stav.zasilka, "číslo zásilky v detailu").toBeTruthy();

  // Číslo zakázky malými písmeny a Enter – jako čtečka.
  const pole = detail.getByRole("textbox", { name: /Naskenujte nebo napište číslo zakázky/ });
  await pole.fill(stav.kod!.toLowerCase());
  await pole.press("Enter");
  await expect(detail.getByRole("status")).toContainText(`Přidáno: ${stav.kod}`, { timeout: 15_000 });
  await expect(detail.locator('[data-tour="zasilky-polozky"]')).toContainText(stav.kod!);

  // Dopravce z nabídky a sledovací číslo → odkaz na sledování u dopravce.
  await detail.getByRole("button", { name: "PPL", exact: true }).click();
  await expect(detail.getByRole("button", { name: "PPL", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
  const sledovaci = detail.getByRole("textbox", { name: "Sledovací číslo" });
  await sledovaci.fill("40900000001");
  await sledovaci.blur();
  await expect(detail.getByRole("link", { name: /Sledovat u dopravce/ })).toHaveAttribute("href", /ppl\.cz.*40900000001/, { timeout: 15_000 });

  await detail.getByRole("button", { name: "Odeslat zásilku (1)" }).click();
  await expect(detail.getByText("Na cestě", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByRole("button", { name: /Odeslat zásilku/ })).toHaveCount(0);
});

test("převzetí v Brně: dlaždice, odškrtnutí číslem a převzít", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na předchozím testu");
  await prihlasSe(page);
  await otevriZasilky(page);
  await prepniPobocku(page, BRNO);

  // Dlaždice „jede k nám“ vyfiltruje příchozí; hledání podle čísla zakázky najde krabici.
  const dlazdice = page.locator('[data-tour="zasilky-ukoly"]').getByRole("button").first();
  await expect(dlazdice).toContainText("jede k nám", { timeout: 20_000 });
  await expect(dlazdice).toBeEnabled();
  await dlazdice.click();
  await page.getByRole("searchbox", { name: "Hledat zásilku" }).fill(stav.kod!);
  const radek = page.locator('[data-tour="zasilky-seznam"]').getByRole("button", { name: new RegExp(stav.zasilka!) });
  await expect(radek).toContainText("k nám");
  await radek.click();

  const detail = page.locator('[data-tour="zasilky-detail"]');
  const pole = detail.getByRole("textbox", { name: /Naskenujte nebo napište číslo zakázky/ });
  await pole.fill(stav.kod!);
  await pole.press("Enter");
  await expect(detail.getByRole("status")).toContainText("označena k převzetí", { timeout: 10_000 });
  await detail.getByRole("button", { name: "Převzít 1 zakázku" }).click();
  await expect(detail.getByText(/✓ převzato/)).toBeVisible({ timeout: 15_000 });
  await expect(detail.getByText("Převzato", { exact: true }).first()).toBeVisible();
});

test("odkaz z detailu zakázky otevře zásilku; modul zase vypnout", async ({ page }) => {
  test.setTimeout(180_000);
  test.skip(!stav.kod || !stav.zasilka, "závisí na předchozím testu");
  await prihlasSe(page);
  try {
    await vidZakazku(page, stav.kod!).first().click();
    const odkaz = page.getByRole("button", { name: stav.zasilka!, exact: true }).first();
    await expect(odkaz).toBeVisible({ timeout: 30_000 });
    await odkaz.click();
    const detail = page.locator('[data-tour="zasilky-detail"]');
    await expect(detail).toContainText(stav.zasilka!, { timeout: 20_000 });
    await expect(detail).toContainText(stav.kod!);
  } finally {
    await page.keyboard.press("Escape").catch(() => undefined);
    await prepniModul(page, false);
  }
});
