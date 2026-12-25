import { expect, test } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Stovky smazaných zakázek: „kdo smazal“ se ptá po dávkách, jeden dlouhý dotaz server odmítl a jméno chybělo. */
test("smazané zakázky: u dlouhého seznamu je vidět, kdo zakázku smazal", async ({ page }) => {
  test.setTimeout(60_000);
  const data = vytvorData(340) as unknown as Record<string, Array<Record<string, unknown>>>;
  const KDO = "77777777-0000-4000-8000-000000000001";
  const ted = new Date().toISOString();
  for (const t of data.tickets) t.deleted_at = ted;
  data.ticket_history = data.tickets.map((t, i) => ({ id: `66666666-0000-4000-8000-${String(i).padStart(12, "0")}`, ticket_id: t.id, service_id: SERVIS, action: "deleted", changed_by: KDO, created_at: ted, details: {} }));
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let nejdelsi = 0;
  await page.route(/rest\/v1\/ticket_history/, (r) => { nejdelsi = Math.max(nejdelsi, r.request().url().length); return r.fallback(); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "settings", category: "orders", subsection: "orders_deleted" } })));
  await expect(page.getByText(KDO.slice(0, 8)).first()).toBeVisible({ timeout: 20_000 });
  expect(await page.getByText(KDO.slice(0, 8)).count()).toBeGreaterThanOrEqual(data.tickets.length);
  expect(nejdelsi).toBeLessThan(8_000);
});
