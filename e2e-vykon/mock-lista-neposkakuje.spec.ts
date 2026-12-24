import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/**
 * Řádky lišty se stahují podle výšky okna a řádek Nastavení pod navigací s nimi.
 * Výsledek nesmí měnit vlastní vstup, jinak se lišta přepočítává pořád dokola.
 */
test("Původní vzhled: připnutá lišta na žádné výšce okna neposkakuje", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 690 });
  await page.addInitScript(() => {
    localStorage.setItem("jobsheet_ui_settings_v1", JSON.stringify({ app: { vzhled: "stary" } }));
    localStorage.setItem("jobsheet_sidebar_pinned", "1");
  });
  await pripojBackend(page, vytvorData(20), { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });

  const skacou: string[] = [];
  // Tak nízko se už položky zkušebního servisu volně nevejdou a řádky se stahují.
  // Zaokrouhlení se opakuje nejvýš po 12 px, proto dvanáct výšek za sebou.
  for (let vyska = 690; vyska < 702; vyska++) {
    await page.setViewportSize({ width: 1440, height: vyska });
    await page.waitForTimeout(500);
    const zmen = await page.evaluate(() => new Promise<number>((hotovo) => {
      const nav = document.querySelector('nav[aria-label="Hlavní navigace"]')!;
      let pocet = 0;
      const hlidac = new MutationObserver((z) => { pocet += z.length; });
      hlidac.observe(nav, { attributes: true, attributeFilter: ["style"] });
      setTimeout(() => { hlidac.disconnect(); hotovo(pocet); }, 300);
    }));
    if (zmen > 0) skacou.push(`${vyska} px: ${zmen}×`);
  }
  expect(skacou).toEqual([]);
  const radek = await page.locator('nav[aria-label="Hlavní navigace"]').evaluate((n) => parseInt(getComputedStyle(n).getPropertyValue("--radek-listy"), 10));
  expect(radek, "řádky jsou stažené, jinak test nic nehlídá").toBeLessThan(60);
});
