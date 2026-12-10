import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, pockejNaZapisSnimku } from "./pomocnici";

/** Počká, až rozdělaný sklad zmizí z localStorage – tedy až ho potvrdí databáze. */
async function pockejNaZapisSkladu(page: Page) {
  await pockejNaZapisSnimku(page, "jobi_sklad_neulozeno_v1");
}

/**
 * Sklad: založení produktu, změna počtu kusů a hlavně to, že se změna
 * opravdu dostane do databáze.
 *
 * Sklad se ukládá jinak než zbytek aplikace – ne jedním zápisem řádku, ale
 * několika požadavky proti snímku toho, co je v databázi. Právě tady se
 * v minulosti povedlo smazat celý sklad odchodem ze stránky ve špatnou
 * chvíli, takže na něj patří vlastní testy.
 */
test.describe.configure({ mode: "serial" });

const produkt = `Díl E2E ${Date.now().toString(36)}`;

async function naSklad(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await expect(page.getByLabel("Hledat produkt").first()).toBeVisible({ timeout: 30_000 });
}

/** Řádek dílu v seznamu (počet kusů, cena). */
function radek(page: Page, nazev: string) {
  return page.locator(`button.sk-radek[data-dil="${nazev}"]`);
}

/** Detail dílu – tady jsou +/− po skladech, Upravit a Smazat. */
function detail(page: Page, nazev: string) {
  return page.getByRole("complementary", { name: `Detail dílu ${nazev}` });
}

async function najdi(page: Page, nazev: string) {
  await page.getByLabel("Hledat produkt").first().fill(nazev);
  await expect(radek(page, nazev)).toBeVisible({ timeout: 20_000 });
}

async function otevriDetail(page: Page, nazev: string) {
  await najdi(page, nazev);
  await radek(page, nazev).click();
  await expect(detail(page, nazev)).toBeVisible();
}

test("nový produkt se založí i s počtem kusů a cenou", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naSklad(page);

  await page.getByRole("button", { name: "Nový díl" }).first().click();
  await page.getByRole("checkbox", { name: "Nepřiřazovat k zařízení" }).check();
  await page.getByLabel("Název dílu").fill(produkt);
  await page.getByLabel("Počáteční stav (ks)").fill("5");
  await page.getByLabel("Prodejní cena (Kč)").fill("249");
  await page.getByRole("button", { name: "Přidat díl" }).click();

  /* Hláška „Díl přidán" se ukazuje teprve po potvrzení z databáze –
     dokud nesvítí, díl je jen na obrazovce. */
  await expect(page.getByText("Díl přidán").first()).toBeVisible({ timeout: 30_000 });
  await najdi(page, produkt);
  await expect(radek(page, produkt)).toContainText("5 ks");
  await pockejNaZapisSkladu(page);
});

test("produkt a počet kusů jsou v databázi, ne jen na obrazovce", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naSklad(page);
  await najdi(page, produkt);
  await expect(radek(page, produkt)).toContainText("5 ks");
  // Cena se hledá v řádku produktu; „249" je i v číslech zakázek na schované stránce.
  await expect(radek(page, produkt)).toContainText("249");
});

test("přidaný kus přežije odchod ze stránky hned po kliknutí", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naSklad(page);
  await otevriDetail(page, produkt);

  await detail(page, produkt).getByRole("button", { name: "Přidat kus" }).first().click();
  await expect(radek(page, produkt)).toContainText("6 ks");

  /* Odchod dřív, než uběhne odklad ukládání (1,2 s). Přesně takhle se dřív
     změny ztrácely – a jednou i celý sklad. */
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await naSklad(page);
  await najdi(page, produkt);
  await expect(radek(page, produkt)).toContainText("6 ks");
  // Až tohle znamená, že kus je v databázi, ne jen v rozdělaném stavu.
  await pockejNaZapisSkladu(page);
});

test("změna skladu při výpadku sítě se doplní sama, až se spojení vrátí", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  await naSklad(page);
  await najdi(page, produkt);

  /* Shodí se jen zápisy do skladu, ne celá síť: aplikace zůstane použitelná
     a test tak trefí přesně ten okamžik, kdy uložení neprojde. */
  await page.route(/\/rest\/v1\/inventory_/, (route) =>
    route.request().method() === "GET" ? route.continue() : route.abort("failed"),
  );

  await radek(page, produkt).click();
  await detail(page, produkt).getByRole("button", { name: "Přidat kus" }).first().click();
  await expect(radek(page, produkt)).toContainText("7 ks");

  const ukazatel = page.locator("[data-neulozene-zmeny]");
  await expect(ukazatel).toBeVisible({ timeout: 60_000 });
  await expect(ukazatel).toContainText("čeká na uložení");

  await page.unroute(/\/rest\/v1\/inventory_/);
  // Sklad si opakování řídí sám; nic se neklikalo.
  await expect(ukazatel).toHaveCount(0, { timeout: 90_000 });

  await pockejNaZapisSkladu(page);

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await naSklad(page);
  await najdi(page, produkt);
  await expect(radek(page, produkt)).toContainText("7 ks");
});

test("prázdný sklad se neuloží místo skutečných dat", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);

  /* Otevřít Sklad a hned zase odejít: komponenta v tu chvíli nemá data a
     bez pojistky by uložila prázdno přes celý sklad servisu. */
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
  await page.waitForTimeout(150);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders" } })));
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 20_000 });

  await pockejNaZapisSkladu(page);

  await page.reload();
  await expect(page.getByRole("button", { name: "+ Nová zakázka" })).toBeVisible({ timeout: 45_000 });
  await naSklad(page);
  await najdi(page, produkt);
  await expect(radek(page, produkt)).toContainText("7 ks");
});

test("úklid: testovací produkty se ze skladu smažou", async ({ page }) => {
  test.setTimeout(180_000);
  await prihlasSe(page);
  await naSklad(page);

  /* Každý běh zakládá vlastní produkt, jinak by se testovací servis zaplnil.
     Maže se přes rozhraní, takže se u toho ověří i mazání. */
  await page.getByLabel("Hledat produkt").first().fill("Díl E2E");
  for (let i = 0; i < 30; i++) {
    const prvni = page.locator('button.sk-radek[data-dil^="Díl E2E "]').first();
    if ((await prvni.count()) === 0) break;
    await prvni.click();
    await page.getByRole("complementary", { name: /^Detail dílu Díl E2E / }).getByRole("button", { name: "Smazat" }).click();
    await page.getByRole("button", { name: "Smazat produkt" }).click();
    await expect(page.getByText("Díl smazán").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
  }
  await pockejNaZapisSkladu(page);
  await expect(page.locator('button.sk-radek[data-dil^="Díl E2E "]')).toHaveCount(0);
});
