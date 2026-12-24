import { expect, test } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/**
 * Filtr na sklad jednoho servisu nesmí po přepnutí na jiný zůstat: takový sklad
 * tam není a všechny díly by vypadaly vyprodané.
 */
test("Přepnutí servisu zruší výběry předchozího ve Skladu", async ({ page }) => {
  const DRUHY = "aaaaaaaa-0000-4000-8000-000000000002";
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(5);
  const kopie = (tabulka: string) => data[tabulka].push(...data[tabulka].map((r) => ({ ...r, id: crypto.randomUUID(), service_id: DRUHY })));
  data.service_memberships.push({ ...data.service_memberships[0], service_id: DRUHY });
  kopie("service_statuses");
  kopie("branches");
  kopie("service_entitlements");
  const id = (s: number, n: number) => `77777777-0000-4000-8000-0000000000${s}${n}`;
  const servisy = [SERVIS, DRUHY];
  data.inventory_warehouses = servisy.flatMap((sv, s) => [1, 2].map((n) => ({ id: id(s, n), service_id: sv, name: `Sklad ${s + 1}${n}`, is_default: n === 1, branch_id: null, order_index: n, created_at: "2026-01-01T00:00:00Z" })));
  data.inventory_products = servisy.map((sv, s) => ({ id: id(s, 5), service_id: sv, name: `Displej ${s + 1}`, model_ids: [], repair_ids: [], stock: 7, price: 100, created_at: "2026-01-01T00:00:00Z" }));
  data.inventory_stock = servisy.map((sv, s) => ({ service_id: sv, product_id: id(s, 5), warehouse_id: id(s, 1), quantity: 7 }));
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/functions/v1/services-list", (r) =>
    r.request().method() === "OPTIONS"
      ? r.fallback()
      : r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ services: servisy.map((s, i) => ({ service_id: s, service_name: `Servis ${i + 1}`, role: "owner" })) }) }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "inventory" } })));

  const sklad = page.locator('[data-tour="page-inventory"]');
  const filtr = sklad.locator("select").filter({ has: page.locator("option", { hasText: "Sklad 11" }) }).first();
  await expect(sklad.getByText("Displej 1").first()).toBeVisible();
  await filtr.selectOption({ label: "Sklad 12" });
  await page.getByRole("button", { name: "Servis: Servis 1" }).click();
  await page.locator(`[data-servis="${DRUHY}"]`).first().click();
  await expect(sklad.getByText("Displej 2").first()).toBeVisible();
  const druhy = sklad.locator("select").filter({ has: page.locator("option", { hasText: "Sklad 21" }) }).first();
  await expect(druhy).toHaveValue("all");
  await expect(sklad.getByText(/\b7\b/).first()).toBeVisible();
});

test("Kalendář po přepnutí servisu neskryje zakázky v jeho vlastních stavech", async ({ page }) => {
  const DRUHY = "aaaaaaaa-0000-4000-8000-000000000002";
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(5);
  data.service_memberships.push({ ...data.service_memberships[0], service_id: DRUHY });
  for (const t of ["branches", "service_entitlements"]) data[t].push(...data[t].map((r) => ({ ...r, id: crypto.randomUUID(), service_id: DRUHY })));
  data.service_statuses.push({ ...data.service_statuses[0], id: crypto.randomUUID(), service_id: DRUHY, key: "vlastni_stav", label: "Vlastní stav", is_final: false });
  const termin = new Date(Date.now() + 3_600_000).toISOString();
  Object.assign(data.tickets[0], { expected_completion_at: termin, customer_name: "Zákazník První", status: data.service_statuses[0].key });
  data.tickets.push({ ...data.tickets[0], id: crypto.randomUUID(), service_id: DRUHY, branch_id: null, code: "DR000001", title: "Zakázka druhého", customer_name: "Zákazník Druhý", status: "vlastni_stav", expected_completion_at: termin });
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.route("**/functions/v1/services-list", (r) =>
    r.request().method() === "OPTIONS"
      ? r.fallback()
      : r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ services: [SERVIS, DRUHY].map((s, i) => ({ service_id: s, service_name: `Servis ${i + 1}`, role: "owner" })) }) }));
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "calendar" } })));
  const kalendar = page.locator('[data-tour="page-calendar"]');
  await expect(kalendar.getByText(/Zákazník První/).first()).toBeVisible();
  await page.getByRole("button", { name: "Servis: Servis 1" }).click();
  await page.locator(`[data-servis="${DRUHY}"]`).first().click();
  await expect(kalendar.getByText(/Zákazník Druhý/).first()).toBeVisible();
});
