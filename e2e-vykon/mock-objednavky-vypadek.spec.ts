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
