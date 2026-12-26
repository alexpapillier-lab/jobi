import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

type Data = Record<string, Record<string, unknown>[]>;
const FIRMA = "cccccccc-0000-4000-8000-0000000000c1";
const firma = (id: string, nazev: string, kod: string) => ({ id, service_id: SERVIS, nazev, kod, ico: "12345678", dic: "CZ12345678", platce_dph: true, archivovana: false, poradi: 0, created_at: new Date().toISOString() });

/** Otevře Nastavení → Firmy; `vypadek.je` = dotazy na firmy končí chybou 503. */
async function otevriFirmy(page: Page, data: Data, vypadek: { je: boolean; zakaznici?: boolean }) {
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "vice_ico" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route(/\/rest\/v1\/firmy\?/, (route) => (vypadek.je && route.request().method() === "GET"
    ? route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ message: "service unavailable" }) })
    : route.fallback()));
  if (vypadek.zakaznici) await page.route(/\/rest\/v1\/customers\?/, (route) => route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify({ message: "service unavailable" }) }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').first().waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", subsection: "service_firmy" } })));
}

/** Nenačtený seznam není „servis nemá další firmy“. */
test("výpadek při načítání firem: seznam se doplní sám, bez obnovení stránky", async ({ page }) => {
  const data = vytvorData(3) as unknown as Data;
  data.firmy = [firma(FIRMA, "Opravy Beta", "B")];
  const vypadek = { je: true };
  await otevriFirmy(page, data, vypadek);
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("firma-radek")).toHaveCount(0);
  vypadek.je = false;
  await expect(page.getByTestId("firma-radek").filter({ hasText: "Opravy Beta" })).toBeVisible({ timeout: 18_000 });
});

test("po obnovení spojení se dotáhne firma přidaná odjinud a výpadek seznam nesmaže", async ({ page }) => {
  const data = vytvorData(3) as unknown as Data;
  data.firmy = [firma(FIRMA, "Opravy Beta", "B")];
  const vypadek = { je: false };
  await otevriFirmy(page, data, vypadek);
  const radky = page.getByTestId("firma-radek");
  await expect(radky).toHaveCount(1);
  data.firmy.push(firma("cccccccc-0000-4000-8000-0000000000c2", "Opravy Gama", "G"));
  vypadek.je = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(1000);
  await expect(radky).toHaveCount(1);
  vypadek.je = false;
  await expect(radky).toHaveCount(2, { timeout: 18_000 });
});

test("telefon: pravidla přiřazení firem se vejdou na šířku obrazovky", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const data = vytvorData(3) as unknown as Data;
  data.firmy = [firma(FIRMA, "Opravy telefonů a tabletů Severovýchod, společnost s ručením omezeným", "B")];
  data.firmy_prirazeni = [{ service_id: SERVIS, zapnuto: true, platne_od: "2026-12-01", vychozi_firma_id: FIRMA }];
  data.firmy_pravidla = [{ id: "p1", service_id: SERVIS, poradi: 1, nazev: "Moje pravidlo", aktivni: true, pobocky: [], zakaznici: [], jen_b2b: true, zarizeni: ["apple"], predani: ["osobne"], firma_id: FIRMA, created_at: new Date().toISOString() }];
  await otevriFirmy(page, data, { je: false });
  const karta = page.locator("[data-tour=firmy-pravidla]");
  await expect(page.getByTestId("pravidlo-firmy")).toBeVisible();
  const presah = await karta.evaluate((k) => {
    const hrana = k.getBoundingClientRect().right;
    return [...k.querySelectorAll<HTMLElement>("*")].filter((e) => e.getBoundingClientRect().right > hrana + 1)
      .map((e) => `${e.tagName} ${(e.getAttribute("aria-label") ?? e.textContent ?? "").slice(0, 40)}`);
  });
  expect(presah).toEqual([]);
  expect(await karta.evaluate((k) => k.getBoundingClientRect().right)).toBeLessThanOrEqual(375);
  if (process.env.SNIMEK) { await page.getByTestId("pravidlo-firmy").scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.SNIMEK }); }
});

test("nenačtené jméno zákazníka v pravidle není smazaný zákazník", async ({ page }) => {
  const data = vytvorData(3) as unknown as Data;
  data.firmy = [firma(FIRMA, "Opravy Beta", "B")];
  data.firmy_prirazeni = [{ service_id: SERVIS, zapnuto: true, platne_od: "2026-12-01", vychozi_firma_id: FIRMA }];
  data.firmy_pravidla = [{ id: "p1", service_id: SERVIS, poradi: 1, nazev: "Moje pravidlo", aktivni: true, pobocky: [], zakaznici: [data.customers[0].id], jen_b2b: false, zarizeni: [], predani: [], firma_id: FIRMA, created_at: new Date().toISOString() }];
  await otevriFirmy(page, data, { je: false, zakaznici: true });
  const karta = page.locator("[data-tour=firmy-pravidla]");
  await expect(page.getByTestId("pravidlo-firmy")).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(karta.getByText(/smazaný/i)).toHaveCount(0);
});
