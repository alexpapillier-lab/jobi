import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Dlouhý název kroku se má zkrátit, ne vytlačit „Spustit ›“ mimo panel. */
test("telefon: výsledky hledání v nápovědě se vejdou do panelu i s tlačítkem Spustit", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await pripojBackend(page, vytvorData(3), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.locator("[data-bottom-nav]").getByRole("button", { name: "Více" }).click();
  // Jednorázová hláška o novém vzhledu může nabídku překrývat, proto klik přímo na prvek.
  await page.locator("[data-oznameni-tlacitko] + button").filter({ visible: true }).dispatchEvent("click");
  const panel = page.getByRole("dialog", { name: "Průvodce a nápověda" });
  const o = (await panel.boundingBox())!;
  let radku = 0;
  for (const dotaz of ["zakázka", "faktura", "nastavení"]) {
    await panel.getByLabel("Hledat v nápovědě").fill(dotaz);
    const radky = panel.getByRole("button", { name: /Spustit ›|Otevřít ↗/ });
    await expect(radky.first()).toBeVisible();
    const prave = await radky.evaluateAll((l) => l.map((b) => b.getBoundingClientRect().right));
    radku += prave.length;
    expect(Math.max(...prave)).toBeLessThanOrEqual(o.x + o.width);
  }
  expect(radku).toBeGreaterThan(3);
});
