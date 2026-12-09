import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, testovaciJmeno, zalozZakazku, zavriDetail } from "./pomocnici";

/**
 * Nastavení → Doplňkové služby → Náhradní zařízení → detail zařízení.
 *
 * Seznam ukazuje jen název, sériové číslo, pobočku a stav (Půjčeno / Volné).
 * Klik na zařízení otevře detail: aktuální stav s odkazem na zakázku,
 * historii zápůjček (kdo půjčil, kdo převzal zpět) a historii zařízení.
 *
 * Pevný název zařízení (seznam je nastavení servisu): test si ho na začátku
 * i na konci smaže, ať po něm nezůstávají řádky.
 */
test.describe.configure({ mode: "serial" });

const nahradni = "Náhradní pro test detailu (E2E)";
const SERIOVE = "SN-DETAIL-E2E";

async function otevriSekci(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings" } })));
  const hledani = page.getByPlaceholder("Hledat v nastavení…");
  await expect(hledani).toBeVisible({ timeout: 20_000 });
  await hledani.fill("náhradní zařízení");
  await page.getByRole("button", { name: /Náhradní zařízení/ }).first().click();
  await hledani.fill("");
  await expect(page.locator('[data-config-nacteno="1"]').filter({ has: page.getByLabel("Nové zařízení") })).toBeVisible({ timeout: 20_000 });
}

const radek = (page: Page) => page.locator(`[data-testid="nahradni-zarizeni"][data-nazev="${nahradni}"]`);

async function smazTestovaciZarizeni(page: Page) {
  for (let i = (await radek(page).count()) - 1; i >= 0; i--) {
    await radek(page).nth(i).click();
    await page.getByTestId("nahradni-detail").getByRole("button", { name: "Smazat zařízení" }).click();
    await expect(page.getByTestId("nahradni-detail")).toHaveCount(0);
    await page.waitForTimeout(800);
  }
  await expect.poll(() => radek(page).count(), { timeout: 20_000 }).toBe(0);
}

async function zpetNaZakazky(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 30_000 });
}

test("detail náhradního zařízení: půjčené se odkazem na zakázku, po vrácení historie s tím, kdo půjčil a kdo převzal", async ({ page }) => {
  test.setTimeout(240_000);
  await prihlasSe(page);
  const zakaznik = testovaciJmeno("E2E detail náhradního");

  // 1) Zařízení do seznamu servisu.
  await otevriSekci(page);
  await smazTestovaciZarizeni(page);
  await page.getByLabel("Nové zařízení").fill(nahradni);
  await page.getByLabel("Nové sériové číslo").fill(SERIOVE);
  await page.locator('[data-tour="settings-content"]').getByRole("button", { name: "Přidat", exact: true }).click();
  await expect(radek(page)).toHaveCount(1, { timeout: 20_000 });
  // Seznam je čistý: žádné řádky „Přidáno … (kdo…)“, stav Volné.
  await expect(page.getByTestId("nahradni-historie")).toHaveCount(0);
  await expect(radek(page)).toContainText(SERIOVE);
  await expect(radek(page).getByTestId("nahradni-stav-seznam")).toHaveText("Volné", { timeout: 20_000 });
  await page.waitForTimeout(1500);

  try {
    // 2) Zakázka a půjčení zařízení ze seznamu.
    await zpetNaZakazky(page);
    const kod = await zalozZakazku(page, { zakaznik, zarizeni: "Pixel 7 (E2E detail náhradního)", nechatOtevrene: true });
    const karta = page.locator("#detail-zapujcka");
    await karta.getByRole("button", { name: "Půjčit náhradní zařízení" }).click({ timeout: 20_000 });
    await karta.getByLabel("Vybrat ze seznamu servisu").selectOption({ label: `${nahradni} · ${SERIOVE}` });
    await karta.getByRole("button", { name: "Uložit půjčení" }).click();
    await expect(karta.getByText("U zákazníka", { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await zavriDetail(page);

    // 3) Detail zařízení: půjčené, v jaké zakázce a komu; odkaz otevře zakázku.
    await otevriSekci(page);
    await expect(radek(page).getByTestId("nahradni-stav-seznam")).toHaveText(`Půjčeno – ${kod}`, { timeout: 20_000 });
    await radek(page).click();
    const detail = page.getByTestId("nahradni-detail");
    const stav = detail.getByTestId("nahradni-stav");
    await expect(stav).toContainText("Půjčeno", { timeout: 20_000 });
    await expect(stav).toContainText(kod);
    await expect(stav).toContainText(zakaznik);
    await stav.getByRole("button", { name: kod }).click();
    await expect(detail).toHaveCount(0);
    const karta2 = page.locator("#detail-zapujcka");
    await expect(karta2).toBeVisible({ timeout: 30_000 });
    await expect(karta2).toContainText(nahradni);

    // 4) Ruční vrácení v zakázce.
    await karta2.getByRole("button", { name: "Vráceno", exact: true }).click();
    await expect(karta2.getByText("U zákazníka", { exact: true })).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(1500);
    await zavriDetail(page);

    // 5) Detail po obnovení (data z databáze): Volné a historie zápůjčky.
    await page.reload();
    await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
    await otevriSekci(page);
    await expect(radek(page).getByTestId("nahradni-stav-seznam")).toHaveText("Volné", { timeout: 20_000 });
    await radek(page).click();
    await expect(detail.getByTestId("nahradni-stav")).toHaveText("Volné", { timeout: 20_000 });
    const zapujcka = detail.getByTestId("nahradni-zapujcka").filter({ hasText: kod });
    await expect(zapujcka).toHaveCount(1);
    const bunky = zapujcka.locator("td");
    await expect(bunky.nth(1)).toHaveText(zakaznik);
    // Půjčil a Převzal zpět: přihlášený uživatel, ne „—“ jako u starých zápůjček.
    await expect(bunky.nth(3)).not.toHaveText("—");
    await expect(bunky.nth(3)).not.toHaveText("");
    await expect(bunky.nth(4)).not.toHaveText("—");
    await expect(bunky.nth(5)).not.toHaveText("—");
    await expect(bunky.nth(5)).toHaveText((await bunky.nth(3).textContent()) ?? "");
    // Historie zařízení: přidání s tím, kdo ho přidal.
    await expect(detail.getByTestId("nahradni-historie-zarizeni")).toContainText("Přidáno");
    await detail.getByRole("button", { name: "Zavřít" }).click();
  } finally {
    // 6) Úklid: zařízení ze seznamu servisu pryč (zakázka zůstane jako ostatní testovací).
    // Po pádu uprostřed může zůstat otevřený detail zařízení nebo zakázky – nejdřív pryč s ním.
    if (await page.getByTestId("nahradni-detail").isVisible().catch(() => false)) {
      await page.getByTestId("nahradni-detail").getByRole("button", { name: "Zavřít" }).click().catch(() => {});
    }
    if (await page.locator("#detail-zapujcka").isVisible().catch(() => false)) await zavriDetail(page).catch(() => {});
    if (!(await page.getByLabel("Nové zařízení").isVisible().catch(() => false))) await otevriSekci(page);
    await smazTestovaciZarizeni(page);
  }
});
