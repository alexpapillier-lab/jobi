import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Vyplněná odměna se Escapem ani klepnutím vedle okna nezahodí bez zeptání. */
test("Přidat odměnu: rozepsaný formulář se nezahodí omylem", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "tym" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/odmeny_prehled", (route) => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
    body: JSON.stringify({ zapnuto: true, admin: true, radky: [], rucni: [], pravidla: [{ id: "p1", nazev: "Sklo", typ: "castka", hodnota: 50 }] }),
  }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "odmeny" } })));

  const pridat = page.getByRole("button", { name: "+ Přidat odměnu" });
  const okno = page.getByRole("dialog", { name: "Přidat odměnu" });
  const dotaz = page.getByText("Zahodit rozepsanou odměnu?");

  // Prázdný formulář se zavře hned.
  await pridat.click();
  await expect(okno).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(okno).toBeHidden();

  await pridat.click();
  const poznamka = okno.getByLabel(/Poznámka/);
  await poznamka.fill("Prodané sklo u pultu");
  await page.keyboard.press("Escape");
  await expect(dotaz).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dotaz).toBeHidden();
  await expect(poznamka).toHaveValue("Prodané sklo u pultu");

  await page.mouse.click(5, 5);
  await expect(dotaz).toBeVisible();
  await page.getByRole("button", { name: "Zahodit", exact: true }).click();
  await expect(okno).toBeHidden();
});

/** Dlouhý název zakázky okno na mobilu neroztáhne přes okraj; víc oprav = správný tvar věty. */
test("Přidat odměnu na mobilu: okno se zakázkou se vejde a varuje česky správně", async ({ page }) => {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "tym" });
  const oprava = (id: string, name: string) => ({ id, name, price: 1000, nabidnuto: true });
  Object.assign(data.tickets[0], {
    title: "Samsung Galaxy S26 Ultra 5G Enterprise Edition, prasklé zadní sklo a rámeček",
    performed_repairs: [oprava("o1", "Sklo zadní"), oprava("o2", "Sklo přední")],
  });
  const kod = String(data.tickets[0].code);
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/rest/v1/rpc/odmeny_prehled", (route) => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
    body: JSON.stringify({ zapnuto: true, admin: true, radky: [], rucni: [], pravidla: [{ id: "p1", nazev: "Sklo", typ: "castka", hodnota: 50, hledat: "Sklo" }] }),
  }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "odmeny" } })));
  await page.getByRole("button", { name: "+ Přidat odměnu" }).click();
  await page.setViewportSize({ width: 375, height: 800 });
  const okno = page.getByRole("dialog", { name: "Přidat odměnu" });
  await okno.getByLabel("Hledat zakázku").fill(kod);
  await okno.getByRole("button", { name: new RegExp(kod) }).first().click();
  await expect(okno.getByRole("button", { name: "Odebrat" })).toBeVisible();
  expect(await okno.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await expect(okno.getByTestId("odmena-dvoji")).toContainText("jsou opravy „Sklo zadní“, „Sklo přední“ označené");
});
