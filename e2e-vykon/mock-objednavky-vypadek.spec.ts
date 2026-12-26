import { expect, test } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Nepovedené obnovení dřív panel s objednávkami z webu schovalo, jako by žádné nebyly. */
test("objednávky z webu při výpadku nezmizí", async ({ page }) => {
  const data = vytvorData(5) as unknown as Record<string, unknown[]>;
  const ted = new Date().toISOString();
  data.web_objednavky = [{
    id: "00000000-0000-4000-8000-0000000ab001", service_id: SERVIS, branch_id: null, externi_cislo: "WEB-VYPADEK-1", zdroj: "web", stav: "nova",
    zakaznik_jmeno: "Testovací Objednávka", zakaznik_telefon: null, zakaznik_email: null, zarizeni: "iPhone 13", popis_zavady: "displej",
    ticket_id: null, claim_id: null, created_at: ted, updated_at: ted, prilohy: [],
  }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let vypadek = false;
  let odmitnuto = 0;
  await page.route(/rest\/v1\/web_objednavky/, (r) => {
    if (!vypadek || r.request().method() === "OPTIONS") return r.fallback();
    odmitnuto += 1;
    return r.fulfill({ status: 400, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ code: "XX000", message: "vypadek" }) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const objednavka = page.getByText("WEB-VYPADEK-1").first();
  await expect(objednavka).toBeVisible({ timeout: 15_000 });
  vypadek = true;
  await page.evaluate(() => window.dispatchEvent(new Event("jobsheet:objednavky-zmena")));
  await expect.poll(() => odmitnuto).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(objednavka).toBeVisible();
});

/** Pravidelná kontrola se ptá jen na nevyřízené; vyřízené se dočtou, až když některá nevyřízená zmizí. */
test("objednávky z webu: kontrola po návratu do okna nenačítá vyřízené, převedenou objednávku ale přesune", async ({ page }) => {
  const data = vytvorData(5) as unknown as Record<string, unknown[]>;
  const ted = new Date().toISOString();
  const objednavka = (n: number, stav: string) => ({
    id: `00000000-0000-4000-8000-0000000ab00${n}`, service_id: SERVIS, branch_id: null, externi_cislo: `WEB-KONTROLA-${n}`, zdroj: "web", stav,
    zakaznik_jmeno: "Testovací Objednávka", zakaznik_telefon: null, zakaznik_email: null, zarizeni: "iPhone 13", popis_zavady: "displej",
    ticket_id: null, claim_id: null, created_at: ted, updated_at: ted, prilohy: [],
  });
  let radky = [objednavka(1, "nova"), objednavka(2, "nova"), objednavka(3, "prevedeno")];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let otevrenych = 0, vyrizenych = 0;
  await page.route(/rest\/v1\/web_objednavky\?/, (r) => {
    const stavy = new URL(r.request().url()).searchParams.get("stav");
    if (r.request().method() !== "GET" || !stavy) return r.fallback();
    if (stavy.includes("prevedeno")) vyrizenych += 1; else otevrenych += 1;
    return r.fulfill({ headers: { "access-control-allow-origin": "*" }, contentType: "application/json", json: radky.filter((o) => stavy.includes(o.stav)) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await expect(page.getByText("WEB-KONTROLA-1").first()).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500); // doběhne i dotažení po připojení živého odběru
  const navrat = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  // Nová objednávka se ukáže, vyřízené se kvůli ní nečtou.
  let predOtevrenych = otevrenych;
  const predVyrizenych = vyrizenych;
  radky = [...radky, objednavka(4, "nova")];
  await navrat();
  await expect(page.getByText("WEB-KONTROLA-4").first()).toBeVisible();
  expect(otevrenych).toBeGreaterThan(predOtevrenych);
  expect(vyrizenych).toBe(predVyrizenych);

  // Převedená jinde: zmizí z nevyřízených a načte se vše.
  predOtevrenych = otevrenych;
  radky = radky.map((o) => (o.externi_cislo === "WEB-KONTROLA-2" ? { ...o, stav: "prevedeno" } : o));
  await navrat();
  await expect(page.getByText("WEB-KONTROLA-2")).toHaveCount(0);
  await expect.poll(() => vyrizenych).toBeGreaterThan(predVyrizenych);
  await page.getByRole("button", { name: "Vyřízené", exact: true }).click();
  await expect(page.getByText("WEB-KONTROLA-2").first()).toBeVisible();
  await expect(page.getByText("WEB-KONTROLA-3").first()).toBeVisible();
});
