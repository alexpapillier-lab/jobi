import { expect, test, type Page } from "@playwright/test";
import { POBOCKA, UZIVATEL, pripojBackend, vytvorData } from "./mock/backend";

/** Oznámení k předplatnému se na telefonu nesmí překrývat s lištou ani přetékat. */
async function otevri(page: Page, rpc: string, odpoved: unknown) {
  await page.setViewportSize({ width: 375, height: 812 });
  await pripojBackend(page, vytvorData(3) as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route(`**/rest/v1/rpc/${rpc}`, (r) => (r.request().method() === "OPTIONS" ? r.fallback() : r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: odpoved })));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
}

test("telefon: pruh o limitu tarifu nezakrývá spodní lištu", async ({ page }) => {
  await otevri(page, "servis_limity", {
    limitClenu: 1, limitPobocek: 1, aktivnichClenu: 2, aktivnichPobocek: 1, vLimitu: false, jsemPozastaveny: false, smimVybirat: true,
    clenove: [{ userId: UZIVATEL, role: "owner", pozastaveno: false, jmeno: "Karel", email: null }, { userId: "u2", role: "member", pozastaveno: false, jmeno: "Eva", email: null }],
    pobocky: [{ id: POBOCKA, nazev: "Hlavní", vychozi: true, pozastavena: false }],
  });
  const pruh = page.getByRole("status").filter({ hasText: "Servis je nad limitem tarifu" });
  await expect(pruh).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("[data-bottom-nav] button").first()).toBeVisible();
  const p = (await pruh.boundingBox())!;
  const vrsky = await page.locator("[data-bottom-nav] button").evaluateAll((l) => l.map((b) => b.getBoundingClientRect().top));
  expect(p.y + p.height).toBeLessThanOrEqual(Math.min(...vrsky));
  expect(p.x).toBeGreaterThanOrEqual(0);
  expect(p.x + p.width).toBeLessThanOrEqual(375);
});

test("telefon: číslo účtu a kopírování se vejdou do okna s platbou", async ({ page }) => {
  await otevri(page, "platba_meho_servisu", { nazev: "Ukázka", castka: 1312.5, provize: 912.5, provizeZakazek: 5, obdobi: "2026-12", splatnost: "2026-12-09", dniPoSplatnosti: 0, ucet: "123456-2000145399/0800", vs: "202612001" });
  const okno = page.locator("[data-platba-servisu]");
  await expect(okno).toBeVisible({ timeout: 20_000 });
  await expect(okno.locator("[data-platba-rozpis]")).toContainText("912,50");
  await expect(okno.locator("img")).toBeVisible();
  const o = (await okno.boundingBox())!;
  const pravy = await okno.locator("*").evaluateAll((l) => Math.max(...l.map((e) => e.getBoundingClientRect().right)));
  expect(pravy).toBeLessThanOrEqual(o.x + o.width);
});
