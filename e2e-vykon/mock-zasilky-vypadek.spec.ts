import { expect, test } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, pripojBackend, vytvorData } from "./mock/backend";

type Data = Record<string, Record<string, unknown>[]>;
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";

/** Objednaná zásilka se při krátkém výpadku nesmí ukázat jako neobjednaná. */
test("výpadek objednávek dopravců při obnovení: u zásilek zůstane poslední známý stav", async ({ page }) => {
  const data = vytvorData(3) as unknown as Data;
  const kdy = new Date().toISOString();
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, created_at: kdy });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, zasilky: true } }];
  const zasilka = (cislo: number) => ({ id: `zas${cislo}`, service_id: SERVIS, cislo, from_branch_id: POBOCKA, to_branch_id: BRNO, status: "sent", carrier: "", tracking_number: "", note: "", created_by: UZIVATEL, created_at: kdy, sent_at: kdy, sent_by: UZIVATEL, ticket_shipment_items: [] });
  const zasilky = [zasilka(1), zasilka(2)];
  data.ticket_shipment_dpd = [{ id: "d1", service_id: SERVIS, shipment_id: "zas1", mode: "label", varianta: "standard_shop", parcels: 1, parcel_numbers: ["0530"], status: "created", created_at: kdy }];
  data.ticket_shipment_ppl = [{ id: "x2", service_id: SERVIS, shipment_id: "zas2", parcels: 1, shipment_numbers: ["777"], status: "in_transit", created_at: kdy }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const hlavicky = { "access-control-allow-origin": "*", "content-type": "application/json" };
  let vypadek = false, odmitnuto = 0;
  await page.route(/\/rest\/v1\/ticket_shipments\?/, (route) => (route.request().method() === "GET" ? route.fulfill({ headers: hlavicky, json: zasilky }) : route.fallback()));
  await page.route(/\/rest\/v1\/ticket_shipment_(dpd|ppl)\?/, (route) => {
    if (!vypadek || route.request().method() !== "GET") return route.fallback();
    odmitnuto += 1;
    return route.fulfill({ status: 503, headers: hlavicky, json: { message: "service unavailable" } });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').first().waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "zasilky" } })));
  const radky = page.locator(".zs-radek");
  await expect(radky.filter({ hasText: "DPD" })).toHaveCount(1);
  await expect(radky.filter({ hasText: "PPL" })).toHaveCount(1);
  vypadek = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => odmitnuto, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(800);
  await expect(radky.filter({ hasText: "DPD" })).toHaveCount(1);
  await expect(radky.filter({ hasText: "PPL" })).toHaveCount(1);
});

/** Objednání u dopravce po krátkém výpadku nastavení nesmí zmizet, dokud se stránka neotevře znovu. */
test("výpadek nastavení dopravců při otevření: volba dopravce se po obnovení objeví", async ({ page }) => {
  const data = vytvorData(3) as unknown as Data;
  const kdy = new Date().toISOString();
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, created_at: kdy });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, zasilky: true } }];
  data.preprava_dpd = [{ service_id: SERVIS, zapnuto: true, dsw: "1", testovaci: true, ma_klic: true, updated_at: kdy }];
  data.preprava_ppl = [{ service_id: SERVIS, zapnuto: true, client_id: "1", produkt: "PRIV", ma_klic: true, updated_at: kdy }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const hlavicky = { "access-control-allow-origin": "*", "content-type": "application/json" };
  const zasilky = [{ id: "zas1", service_id: SERVIS, cislo: 1, from_branch_id: POBOCKA, to_branch_id: BRNO, status: "sent", carrier: "", tracking_number: "", note: "", created_by: UZIVATEL, created_at: kdy, sent_at: kdy, sent_by: UZIVATEL, ticket_shipment_items: [] }];
  let vypadek = true, odmitnuto = 0;
  await page.route(/\/rest\/v1\/ticket_shipments\?/, (route) => (route.request().method() === "GET" ? route.fulfill({ headers: hlavicky, json: zasilky }) : route.fallback()));
  await page.route(/\/rest\/v1\/preprava_(dpd|ppl)\?/, (route) => {
    if (!vypadek || route.request().method() !== "GET") return route.fallback();
    odmitnuto += 1;
    return route.fulfill({ status: 500, headers: hlavicky, json: { message: "service unavailable" } });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').first().waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "zasilky" } })));
  await page.locator(".zs-radek").first().click();
  await expect.poll(() => odmitnuto, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const prepinac = page.locator('[aria-label="Dopravce přepravy"]');
  await expect(prepinac).toHaveCount(0);
  vypadek = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(prepinac).toBeVisible({ timeout: 10_000 });
  await expect(prepinac).toContainText("DPD");
  await expect(prepinac).toContainText("PPL");
});
