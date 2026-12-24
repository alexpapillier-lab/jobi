import { test, expect, type Page } from "@playwright/test";
import { prihlasSe } from "./pomocnici";

/**
 * Hustota seznamu zakázek: „Kompaktní extra“ musí mít nejnižší řádek.
 *
 * Po převodu „Seznamu“ a „Kompaktního“ na tabulku zůstalo „Kompaktní extra“
 * kartou a bylo na počítači vyšší než „Kompaktní“ (44 px proti 38 px).
 * Měří se rozteč řádků – vzdálenost horních hran sousedních zakázek:
 * v obou vzhledech musí platit extra kompaktní < kompaktní < seznam.
 * (V původním vzhledu měly „Kompaktní“ a „Seznam“ dlouho stejně vysoký řádek.)
 */
async function nastav(page: Page, rezim: string, novyVzhled: boolean) {
  await page.evaluate(
    ([r, novy]) => {
      const klic = "jobsheet_ui_settings_v1";
      const cfg = JSON.parse(localStorage.getItem(klic) || "{}");
      cfg.app = { ...(cfg.app ?? {}), vzhled: novy ? "novy" : "stary", novyVzhled: novy };
      cfg.orders = { ...(cfg.orders ?? {}), displayMode: r };
      localStorage.setItem(klic, JSON.stringify(cfg));
      // Volba vzhledu má vlastní klíč, který má přednost (theme/novyVzhled.ts).
      localStorage.setItem("jobsheet_vzhled_v1", novy ? "novy" : "stary");
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
      window.dispatchEvent(new StorageEvent("storage", { key: klic }));
    },
    [rezim, novyVzhled] as const,
  );
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-ui")))
    .toBe(novyVzhled ? "kalibr" : null);
  await page.waitForTimeout(400);
}

/** Průměrná rozteč viditelných řádků zakázek v pixelech. */
async function roztec(page: Page): Promise<number> {
  return page.evaluate(() => {
    const radky = [...document.querySelectorAll("[data-zakazka-id]")].filter((e) => e.getClientRects().length > 0);
    const hrany = radky.map((e) => e.getBoundingClientRect().top);
    const kroky = hrany.slice(1).map((v, i) => v - hrany[i]).filter((v) => v > 0);
    return kroky.length ? kroky.reduce((a, b) => a + b, 0) / kroky.length : 0;
  });
}

test("zakázky: extra kompaktní řádek je nižší než kompaktní a ten nižší než seznam", async ({ page }) => {
  test.setTimeout(240_000);
  await prihlasSe(page);
  await expect(page.locator("[data-zakazka-id]").nth(2)).toBeVisible({ timeout: 30_000 });

  try {
    for (const [sirka, vyska] of [[1440, 1000], [375, 812], [320, 812]] as const) {
      await page.setViewportSize({ width: sirka, height: vyska });
      for (const novyVzhled of [true, false]) {
        const r: Record<string, number> = {};
        for (const rezim of ["compact-extra", "compact", "list"]) {
          await nastav(page, rezim, novyVzhled);
          r[rezim] = await roztec(page);
          expect(r[rezim], `řádky zakázek jsou vidět (${rezim})`).toBeGreaterThan(0);
        }
        const kde = `${sirka} px, ${novyVzhled ? "nový" : "starý"} vzhled: ${JSON.stringify(r)}`;
        expect(r["compact-extra"], `extra kompaktní < kompaktní (${kde})`).toBeLessThan(r["compact"]);
        expect(r["compact"], `kompaktní < seznam (${kde})`).toBeLessThan(r["list"]);
      }
    }
  } finally {
    // Předvolby se ukládají k účtu; ostatní testy čekají výchozí seznam a nový vzhled.
    await page.evaluate(() => {
      const klic = "jobsheet_ui_settings_v1";
      const cfg = JSON.parse(localStorage.getItem(klic) || "{}");
      if (cfg.app) { delete cfg.app.vzhled; delete cfg.app.novyVzhled; }
      cfg.orders = { ...(cfg.orders ?? {}), displayMode: "list" };
      localStorage.setItem(klic, JSON.stringify(cfg));
      localStorage.setItem("jobsheet_vzhled_v1", "novy");
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    }).catch(() => {});
    await page.waitForTimeout(1500);
  }
});
