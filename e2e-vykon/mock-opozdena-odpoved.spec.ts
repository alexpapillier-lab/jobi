import { expect, test } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Pomalá odpověď k předchozí zakázce nesmí přepsat historii té, která je otevřená teď. */
test("historie zakázky: opožděná odpověď jiné zakázky ji nepřepíše", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const data = vytvorData(5) as unknown as Record<string, Array<Record<string, unknown>>>;
  const [a, b] = data.tickets;
  const zaznam = (t: Record<string, unknown>, text: string, n: number) => ({ id: `66666666-0000-4000-8000-00000000000${n}`, ticket_id: t.id, service_id: SERVIS, action: "cancel_reason", changed_by: null, created_at: new Date().toISOString(), details: { duvod: "jine", poznamka: text } });
  data.ticket_history = [zaznam(a, "ZMENA PRVNI", 1), zaznam(b, "ZMENA DRUHA", 2)];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let pustPrvni = () => {};
  const cekani = new Promise<void>((r) => { pustPrvni = r; });
  let prvniHotova = false;
  await page.route(/rest\/v1\/ticket_history/, async (r) => {
    if (r.request().method() !== "OPTIONS" && r.request().url().includes(String(a.id))) { await cekani; await r.fallback(); prvniHotova = true; return; }
    await r.fallback();
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const historie = async (id: unknown) => {
    await page.evaluate((i) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", openTicketId: i } })), id);
    await page.waitForTimeout(700);
    await page.getByRole("button", { name: "Další akce" }).last().click();
    await page.getByRole("menuitem", { name: "Historie", exact: true }).click();
  };
  await historie(a.id);
  await page.keyboard.press("Escape");
  await historie(b.id);
  await expect(page.getByText("ZMENA DRUHA").first()).toBeVisible();
  pustPrvni();
  await expect.poll(() => prvniHotova).toBe(true);
  await page.waitForTimeout(800);
  await expect(page.getByText("ZMENA DRUHA").first()).toBeVisible();
  await expect(page.getByText("ZMENA PRVNI")).toHaveCount(0);
});
