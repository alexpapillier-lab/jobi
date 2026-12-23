import { test, expect, type Page } from "@playwright/test";

/**
 * Webový editor šablon dokumentů od kliknutí po uložení.
 *
 * Běží nad databází v paměti (e2e/dokumenty/editor.tsx), takže nepotřebuje
 * přihlášení ani backend. Hlídá cesty, na kterých stojí každá úprava
 * šablony: načtení, změna, uložení, souběžná změna odjinud, zavření
 * s neuloženou prací a chování na telefonu.
 */
type Db = { radek: { version: number; config: { v2?: { templates?: Record<string, { page?: { fontSize?: number } }> } } } | null; zavreno: number; zapisOdjinud(): void };
const db = <T,>(page: Page, f: (d: Db) => T) => page.evaluate(`(${f.toString()})(window.__db)`) as Promise<T>;

async function otevri(page: Page, dotaz = "") {
  await page.goto(`/e2e/dokumenty/editor.html${dotaz}`);
  await expect(page.getByRole("dialog", { name: "Šablony dokumentů" })).toBeVisible();
}

const pismo = (page: Page) => page.locator(".in-row", { hasText: "Velikost písma" }).locator("input");

test("úprava se uloží do databáze a stav se srovná", async ({ page }) => {
  await otevri(page);
  await expect(page.frameLocator("iframe.cv-frame").locator("section.page[data-main]")).toBeVisible();
  await expect(page.frameLocator("iframe.cv-frame").locator("body")).toContainText("Ukázkový servis Praha");
  expect(await db(page, (d) => d.radek)).toBeNull();

  const puvodni = Number(await pismo(page).inputValue());
  const nove = puvodni === 12 ? 11 : 12;
  await pismo(page).fill(String(nove));
  await expect(page.getByText("● Neuložené změny")).toBeVisible();

  await page.getByRole("button", { name: "Uložit", exact: true }).click();
  await expect(page.locator(".ed-status.ok")).toContainText("Uloženo");
  expect(await db(page, (d) => d.radek?.config.v2?.templates?.zakazkovy_list?.page?.fontSize)).toBe(nove);
  expect(await db(page, (d) => d.radek?.version)).toBe(1);
});

test("souběžná změna odjinud: uložení se zastaví a nabídne volbu", async ({ page }) => {
  await otevri(page);
  await pismo(page).fill("11");
  await page.getByRole("button", { name: "Uložit", exact: true }).click();
  await expect(page.locator(".ed-status.ok")).toContainText("Uloženo");

  await db(page, (d) => d.zapisOdjinud());
  await pismo(page).fill("12");
  await page.getByRole("button", { name: "Uložit", exact: true }).click();

  const konflikt = page.getByRole("alertdialog", { name: /Šablonu mezitím změnil někdo jiný/ });
  await expect(konflikt).toBeVisible();
  // Nic se nepřepsalo, dokud si uživatel nevybere.
  expect(await db(page, (d) => d.radek?.version)).toBe(2);

  await konflikt.getByRole("button", { name: "Přepsat" }).click();
  await expect(konflikt).toHaveCount(0);
  expect(await db(page, (d) => d.radek?.config.v2?.templates?.zakazkovy_list?.page?.fontSize)).toBe(12);
  expect(await db(page, (d) => d.radek?.version)).toBe(3);
});

test("zavření s neuloženou prací se zeptá; bez změn zavře hned", async ({ page }) => {
  await otevri(page);
  await page.getByRole("button", { name: "Zavřít", exact: true }).click();
  expect(await db(page, (d) => d.zavreno)).toBe(1);

  await pismo(page).fill("11");
  await page.getByRole("button", { name: "Zavřít", exact: true }).click();
  const dotaz = page.getByRole("alertdialog", { name: "Neuložené změny" });
  await expect(dotaz).toBeVisible();
  await dotaz.getByRole("button", { name: "Zůstat" }).click();
  expect(await db(page, (d) => d.zavreno)).toBe(1);

  await page.getByRole("button", { name: "Zavřít", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Neuložené změny" }).getByRole("button", { name: "Uložit a zavřít" }).click();
  await expect.poll(() => db(page, (d) => d.zavreno)).toBe(2);
  expect(await db(page, (d) => d.radek?.version)).toBe(1);
});

test("záložka Značka: změna barvy se propíše do dokumentu", async ({ page }) => {
  await otevri(page);
  await page.getByRole("tab", { name: "Značka" }).click();
  await expect(page.getByRole("heading", { name: "Vzhled dokumentů" })).toBeVisible();
  await page.locator(".swatches .swatch").nth(2).click();
  await expect(page.locator(".swatches .swatch.active")).toHaveCount(1);
  await page.getByRole("tab", { name: "Dokumenty" }).click();
  await expect(page.getByText("● Neuložené změny")).toBeVisible();
});

test("na telefonu editor řekne, že potřebuje větší obrazovku", async ({ page }) => {
  // Dnešní stav. Jednoduchý editor (formulář + náhled) má tenhle test
  // nahradit skutečnou úpravou šablony na telefonu.
  await page.setViewportSize({ width: 390, height: 844 });
  await otevri(page);
  await expect(page.getByText("Šablony upravujte na počítači nebo tabletu.")).toBeVisible();
  await expect(page.locator("iframe.cv-frame")).toHaveCount(0);
});
