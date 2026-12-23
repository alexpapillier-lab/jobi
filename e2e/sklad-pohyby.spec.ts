import { test, expect, type Page } from "@playwright/test";
import { prihlasSe, pockejNaZapisSnimku } from "./pomocnici";

/**
 * Sklad: hledání podle EAN, detail dílu, příjem a výdej s historií pohybů
 * a příjem skenem – na počítači i na telefonu (375 × 812).
 *
 * Příjem, výdej a přesun jdou přes RPC (`sklad_pohyb`, `sklad_presun`), ne
 * přes ukládání celého skladu, a zapisují se do `inventory_movements`. Proto
 * se počet kusů vždy ověřuje i po přenačtení stránky.
 */
test.describe.configure({ mode: "serial" });

const stamp = Date.now().toString(36);
const DIL = `Díl pohyby E2E ${stamp}`;
/* Vlastní EAN pro každý běh; 13 číslic, aby ho aplikace poznala jako kód. */
const EAN = `859${String(Date.now()).slice(-10)}`;

async function naSklad(page: Page) {
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));
        return page.getByLabel("Hledat produkt").first().isVisible().catch(() => false);
      },
      { timeout: 45_000, message: "Stránka Sklad se neotevřela." },
    )
    .toBe(true);
}

function radek(page: Page) {
  return page.locator(`button.sk-radek[data-dil="${DIL}"]`);
}

function detail(page: Page) {
  return page.getByRole("complementary", { name: `Detail dílu ${DIL}` });
}

async function kusyVRadku(page: Page): Promise<number> {
  const text = await radek(page).locator(".sk-kusy").innerText();
  return Number(text.match(/(\d+)\s*ks/)?.[1] ?? -1);
}

/** Čtečka čárových kódů píše jako klávesnice a končí Enterem. */
async function naskenujDoHledani(page: Page, kod: string) {
  const pole = page.getByLabel("Hledat produkt").first();
  await pole.fill(kod);
  await pole.press("Enter");
}

test("nový díl s EAN se založí přes formulář s popisky", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naSklad(page);

  await page.getByRole("button", { name: "Nový díl" }).first().click();
  await page.getByRole("checkbox", { name: "Nepřiřazovat k zařízení" }).check();
  await page.getByLabel("Název dílu").fill(DIL);
  await page.getByLabel("Počáteční stav (ks)").fill("3");
  await page.getByLabel("Prodejní cena (Kč)").fill("590");
  await page.getByLabel("EAN / čárový kód").fill(EAN);
  await page.getByRole("button", { name: "Přidat díl" }).click();
  await expect(page.getByText("Díl přidán").first()).toBeVisible({ timeout: 30_000 });
  await pockejNaZapisSnimku(page, "jobi_sklad_neulozeno_v1");
});

test("sken EAN otevře detail, příjem přidá kusy a zapíše se do historie", async ({ page }) => {
  test.setTimeout(150_000);
  await prihlasSe(page);
  await naSklad(page);

  await naskenujDoHledani(page, EAN);
  await expect(detail(page)).toBeVisible({ timeout: 20_000 });
  await expect(detail(page)).toContainText(`EAN ${EAN}`);
  await expect(radek(page)).toBeVisible();
  expect(await kusyVRadku(page)).toBe(3);

  await detail(page).getByRole("button", { name: "Příjem" }).click();
  const dialog = page.getByRole("dialog", { name: "Příjem na sklad" });
  await dialog.getByRole("button", { name: "O kus více" }).click();
  await dialog.getByLabel("Poznámka").fill("Dodací list E2E");
  await dialog.getByRole("button", { name: "Přijmout 2 ks" }).click();
  await expect(page.getByText(/Přijato 2 ks/).first()).toBeVisible({ timeout: 30_000 });
  expect(await kusyVRadku(page)).toBe(5);

  // Historie se načítá s malým odkladem (po +/− se ukládá se zpožděním).
  const historie = detail(page);
  await expect(historie.getByText(/Příjem · Dodací list E2E/)).toBeVisible({ timeout: 20_000 });
  await expect(historie.getByText("+2", { exact: true })).toBeVisible();

  // S jediným skladem není kam přesouvat – tlačítko je vidět, ale vypnuté.
  const presun = detail(page).getByRole("button", { name: "Přesun" });
  if ((await page.locator("select[aria-label='Který sklad ukazovat']").count()) === 0) await expect(presun).toBeDisabled();

  // V databázi, ne jen na obrazovce.
  await page.reload();
  await naSklad(page);
  await page.getByLabel("Hledat produkt").first().fill(DIL);
  await expect(radek(page)).toBeVisible({ timeout: 20_000 });
  expect(await kusyVRadku(page)).toBe(5);
});

test.describe("na telefonu", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("seznam se vejde na šířku, detail je přes celou obrazovku a výdej se zapíše", async ({ page }) => {
    test.setTimeout(150_000);
    await prihlasSe(page);
    await naSklad(page);

    // Nic nepřetéká do strany a plovoucí „nová zakázka“ nezakrývá lištu skladu.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await expect(page.locator(".sk-lista").getByRole("button", { name: "Příjem zboží" })).toBeVisible();
    // Starý vzhled plovoucí kolečko na Skladu skrývá úplně; v novém je „+“
    // součástí spodní lišty a nesmí do lišty skladu zasahovat.
    const prekryv = await page.evaluate(() => {
      const plus = document.querySelector('[data-tour="orders-fab"]')?.getBoundingClientRect();
      const lista = document.querySelector(".sk-lista")?.getBoundingClientRect();
      if (!plus || !lista) return false;
      return plus.left < lista.right && plus.right > lista.left && plus.top < lista.bottom && plus.bottom > lista.top;
    });
    expect(prekryv, "„+ nová zakázka“ nesmí zakrývat lištu skladu").toBe(false);

    await naskenujDoHledani(page, EAN);
    await expect(detail(page)).toBeVisible({ timeout: 20_000 });
    const box = await detail(page).boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(370);
    await expect(detail(page).getByRole("button", { name: "Zpět na seznam" })).toBeVisible();

    await detail(page).getByRole("button", { name: "Výdej" }).click();
    const dialog = page.getByRole("dialog", { name: "Výdej ze skladu" });
    await dialog.getByLabel("Důvod výdeje").selectOption("Prodej přes pult");
    await dialog.getByRole("button", { name: "Vydat 1 ks" }).click();
    await expect(page.getByText(/Vydáno 1 ks/).first()).toBeVisible({ timeout: 30_000 });
    await expect(detail(page).getByText(/^Skladem 4 ks/)).toBeVisible();
    await expect(detail(page).getByText(/Výdej · Prodej přes pult/)).toBeVisible({ timeout: 20_000 });

    await detail(page).getByRole("button", { name: "Zpět na seznam" }).click();
    await expect(detail(page)).toHaveCount(0);
    expect(await kusyVRadku(page)).toBe(4);
  });

  test("příjem skenem: každý sken přidá kus, vše se přijme najednou", async ({ page }) => {
    test.setTimeout(150_000);
    await prihlasSe(page);
    await naSklad(page);

    await page.locator(".sk-lista").getByRole("button", { name: "Příjem zboží" }).click();
    const dialog = page.getByRole("dialog", { name: "Příjem zboží" });
    const pole = dialog.getByLabel("Naskenujte EAN nebo napište název dílu");
    for (let i = 1; i <= 2; i++) {
      await pole.fill(EAN);
      await pole.press("Enter");
      await expect(dialog.getByText(`v příjmu ${i} ks`)).toBeVisible({ timeout: 10_000 });
    }
    // Neznámý kód nic nepřidá a nabídne založení dílu.
    await pole.fill("8590000000000");
    await pole.press("Enter");
    await expect(dialog.getByRole("button", { name: "Založit díl s tímto EAN" })).toBeVisible();

    await dialog.getByRole("button", { name: "Přijmout 2 ks" }).click();
    await expect(page.getByText(/Přijato 2 ks/).first()).toBeVisible({ timeout: 30_000 });

    await page.reload();
    await naSklad(page);
    await page.getByLabel("Hledat produkt").first().fill(DIL);
    await expect(radek(page)).toBeVisible({ timeout: 20_000 });
    expect(await kusyVRadku(page)).toBe(6);
  });
});

test("úklid: testovací díl se smaže", async ({ page }) => {
  test.setTimeout(120_000);
  await prihlasSe(page);
  await naSklad(page);
  await page.getByLabel("Hledat produkt").first().fill("Díl pohyby E2E");
  for (let i = 0; i < 20; i++) {
    const prvni = page.locator('button.sk-radek[data-dil^="Díl pohyby E2E "]').first();
    if ((await prvni.count()) === 0) break;
    await prvni.click();
    await page.getByRole("complementary", { name: /^Detail dílu Díl pohyby E2E / }).getByRole("button", { name: "Smazat" }).click();
    await page.getByRole("button", { name: "Smazat produkt" }).click();
    await expect(page.getByText("Díl smazán").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(500);
  }
  await pockejNaZapisSnimku(page, "jobi_sklad_neulozeno_v1");
  await expect(page.locator('button.sk-radek[data-dil^="Díl pohyby E2E "]')).toHaveCount(0);
});
