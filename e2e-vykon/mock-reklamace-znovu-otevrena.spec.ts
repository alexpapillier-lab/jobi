import { expect, test } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Reklamace vrácená z hotového stavu do práce nesmí mít staré datum vyřízení. */
test("znovu otevřená reklamace smaže datum vyřízení", async ({ page }) => {
  const data = vytvorData(20) as Record<string, Record<string, unknown>[]>;
  const c = data.warranty_claims[0];
  Object.assign(c, { code: "R26000777", status: "issued", completed_at: "2026-12-01T09:00:00Z", created_at: new Date().toISOString() });
  data.warranty_claims = [c];
  const hotovy = data.service_statuses.find((s) => s.key === "issued")!;
  const rozdelany = data.service_statuses.find((s) => !s.is_final)!;
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: Record<string, unknown>[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/rest/v1/warranty_claims")) zapisy.push(r.postDataJSON()); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openClaimId: id } })), c.id);
  const detail = page.locator(".zk-detail").first();
  await expect(detail.getByText("R26000777").first()).toBeVisible();
  await detail.getByRole("button", { name: String(hotovy.label) }).first().click();
  await page.getByRole("listbox").getByRole("button", { name: String(rozdelany.label), exact: true }).click();
  await expect.poll(() => zapisy.length).toBeGreaterThan(0);
  expect(zapisy[0]).toMatchObject({ status: rozdelany.key, completed_at: null });
});
