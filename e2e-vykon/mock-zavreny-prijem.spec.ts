import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Zavřená „Nová zakázka“ je v DOM pořád, jen průhledná. Nesmí do ní jít
 * klávesnice: Enter na neviditelném tlačítku by založil zakázku.
 */
test("do zavřené Nové zakázky se nedostane klávesnice, do otevřené ano", async ({ page }) => {
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

  const jdeZaostrit = () => page.evaluate(() => {
    const pole = document.querySelector<HTMLElement>(".zk-prijem input:not([type=hidden])");
    pole?.focus();
    return !!pole && document.activeElement === pole;
  });
  expect(await jdeZaostrit()).toBe(false);
  await page.getByRole("button", { name: "Nová zakázka" }).first().click();
  await expect.poll(jdeZaostrit).toBe(true);
});
