import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Tlačítko Zpět zavře okno nebo detail, pak vrátí stránku a teprve nakonec odejde z aplikace. */

async function start(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  const data = vytvorData(20);
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("about:blank");
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  return data.tickets as { id: string; code: string }[];
}
/** Zarážky se přidávají chvíli po kliknutí. */
const zarazek = (page: Page, n: number) => expect.poll(() => page.evaluate(() => (history.state as { jobiZpet?: number } | null)?.jobiZpet ?? 0)).toBe(n);
const detail = (page: Page) => page.locator(".zk-detail:not([inert])");
const seznam = (page: Page) => page.locator('[data-tour="orders-list"]');

for (const [nazev, w, h] of [["počítač", 1440, 900], ["telefon", 390, 797]] as const) {
  test(`${nazev}: Zpět zavře zakázku a aplikace zůstane`, async ({ page }) => {
    const [a] = await start(page, w, h);
    await seznam(page).getByText(a.code).first().click();
    await expect(detail(page)).toBeVisible();
    await zarazek(page, 1);
    await page.goBack();
    await expect(detail(page)).toHaveCount(0);
    await expect(seznam(page)).toBeVisible();
  });
}

test("Zpět projde kartu zákazníka, stránku a pak odejde", async ({ page }) => {
  await start(page, 1440, 900);
  await page.getByRole("button", { name: "Zákazníci", exact: true }).first().click();
  const zakaznici = page.locator('[data-tour="page-customers"]');
  await expect(zakaznici).toBeVisible();
  await zarazek(page, 1);
  await page.goBack();
  await expect(zakaznici).toBeHidden();
  await expect(seznam(page)).toBeVisible();
  // Dál už není kam: další Zpět opravdu odejde.
  await page.goBack();
  await expect.poll(() => page.url()).toBe("about:blank");
});

test("Neodeslaný komentář Zpět nezahodí a zavřený křížek nenechá prázdný krok", async ({ page }) => {
  const [a] = await start(page, 1440, 900);
  await seznam(page).getByText(a.code).first().click();
  await expect(detail(page)).toBeVisible();
  const komentar = detail(page).getByPlaceholder(/koment/i).first();
  await komentar.fill("Zavolat zítra");
  await zarazek(page, 1);
  await page.goBack();
  await expect(detail(page)).toBeVisible();
  await expect(komentar).toHaveValue("Zavolat zítra");
  await expect(page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: /koment/i }).first()).toBeVisible();
});

test("Po zavření křížkem odejde Zpět napoprvé", async ({ page }) => {
  const [a] = await start(page, 1440, 900);
  await seznam(page).getByText(a.code).first().click();
  await expect(detail(page)).toBeVisible();
  await zarazek(page, 1);
  await detail(page).getByRole("button", { name: "Zavřít" }).first().click();
  await expect(detail(page)).toHaveCount(0);
  await page.goBack().catch(() => null);
  await expect.poll(() => page.url()).toBe("about:blank");
});
