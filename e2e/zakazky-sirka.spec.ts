import { test, expect, type Page } from "@playwright/test";
import { prihlasSe } from "./pomocnici";

/**
 * Seznam zakázek se na telefonu nesmí posouvat do stran.
 *
 * V zobrazení „Časová osa“ byl řádek zakázky širší než obrazovka (štítky,
 * stav a cena se nesměly zalomit), takže se celá stránka dala táhnout
 * vodorovně a zařízení ani zákazník nebyly vidět. Hlídá se každé zobrazení
 * zakázek v novém i starém vzhledu na šířce 375 a 320 px.
 */
const REZIMY = ["timeline", "list", "grid", "compact", "compact-extra", "status-grouped"] as const;

async function nastav(page: Page, rezim: string, novyVzhled: boolean) {
  await page.evaluate(
    ([r, novy]) => {
      const klic = "jobsheet_ui_settings_v1";
      const cfg = JSON.parse(localStorage.getItem(klic) || "{}");
      cfg.app = { ...(cfg.app ?? {}), vzhled: novy ? "novy" : "stary", novyVzhled: novy };
      // Volba vzhledu má vlastní klíč, který má přednost (theme/novyVzhled.ts).
      localStorage.setItem("jobsheet_vzhled_v1", novy ? "novy" : "stary");
      cfg.orders = { ...(cfg.orders ?? {}), displayMode: r, zvyrazneniStavu: "plne" };
      localStorage.setItem(klic, JSON.stringify(cfg));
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

test("telefon: seznam zakázek se v žádném zobrazení neposouvá do stran", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await prihlasSe(page);
  await expect(page.locator('[data-tour="page-orders"]')).toBeVisible({ timeout: 30_000 });

  try {
    for (const sirka of [375, 320]) {
      await page.setViewportSize({ width: sirka, height: 812 });
      for (const novyVzhled of [true, false]) {
        for (const rezim of REZIMY) {
          await nastav(page, rezim, novyVzhled);
          const m = await page.evaluate(() => {
            const main = document.querySelector("main");
            const koren = document.documentElement;
            return {
              main: main ? main.scrollWidth - main.clientWidth : 0,
              stranka: koren.scrollWidth - koren.clientWidth,
              radkuMimo: [...document.querySelectorAll("[data-zakazka-id]")].filter(
                (e) => e.getBoundingClientRect().right > window.innerWidth + 1,
              ).length,
            };
          });
          const kde = `${sirka} px, ${novyVzhled ? "nový" : "starý"} vzhled, zobrazení ${rezim}`;
          expect(m.main, `main.scrollWidth <= clientWidth (${kde})`).toBeLessThanOrEqual(0);
          expect(m.stranka, `stránka se neposouvá do stran (${kde})`).toBeLessThanOrEqual(0);
          expect(m.radkuMimo, `žádný řádek zakázky nepřesahuje obrazovku (${kde})`).toBe(0);
        }
      }
    }
  } finally {
    // Předvolby se ukládají k účtu; ostatní testy čekají výchozí seznam a nový vzhled.
    await page.evaluate(() => {
      const klic = "jobsheet_ui_settings_v1";
      const cfg = JSON.parse(localStorage.getItem(klic) || "{}");
      if (cfg.app) { delete cfg.app.vzhled; delete cfg.app.novyVzhled; }
      localStorage.setItem("jobsheet_vzhled_v1", "novy");
      cfg.orders = { ...(cfg.orders ?? {}), displayMode: "list", zvyrazneniStavu: "jemne" };
      localStorage.setItem(klic, JSON.stringify(cfg));
      window.dispatchEvent(new CustomEvent("jobsheet:ui-updated"));
    }).catch(() => {});
    await page.waitForTimeout(1500);
  }
});
