import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

async function priprav(page: Page) {
  const data = vytvorData(20) as Record<string, Record<string, unknown>[]>;
  const [a, b] = data.tickets;
  Object.assign(a, { status: "in_progress", code: "ZKA0001" });
  Object.assign(b, { status: "in_progress", code: "ZKB0002" });
  const [c, d] = data.customers;
  Object.assign(c, { name: "Zákazník Cé" });
  Object.assign(d, { name: "Zákazník Dé" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: { url: string; telo: Record<string, unknown> }[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/rest/v1/")) zapisy.push({ url: r.url(), telo: r.postDataJSON() }); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const jdi = (detail: object) => page.evaluate((x) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: x })), detail);
  return { a, b, c, d, zapisy, jdi };
}

/** Diagnostika se ukládá při zavření detailu – přechod rovnou na jinou zakázku ji nesmí ztratit. */
test("rozepsaná diagnostika se při přechodu na jinou zakázku uloží", async ({ page }) => {
  const { a, b, zapisy, jdi } = await priprav(page);
  const detail = page.locator(".zk-detail").first();
  await jdi({ page: "orders", openTicketId: b.id });
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await jdi({ page: "orders", openTicketId: a.id });
  await expect(detail.getByText("ZKA0001").first()).toBeVisible();
  const pole = detail.getByRole("textbox", { name: "Diagnostický protokol" });
  if (!(await pole.isVisible())) await detail.locator('[aria-controls="detail-diagnostika-obsah"]').click();
  await pole.fill("Vadný konektor nabíjení");
  await jdi({ page: "orders", openTicketId: b.id });
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await expect.poll(() => zapisy.filter((z) => z.url.includes("/tickets") && z.telo.diagnostic_text === "Vadný konektor nabíjení").map((z) => z.url.includes(`id=eq.${String(a.id)}`))).toEqual([true]);
});

/** Formulář úprav patří zákazníkovi, u kterého se otevřel – ne tomu, na kterého se mezitím přešlo. */
test("úprava zákazníka se po přechodu na jiného nezapíše k němu", async ({ page }) => {
  const { c, d, zapisy, jdi } = await priprav(page);
  await jdi({ page: "customers", openCustomerId: c.id });
  await expect(page.getByRole("heading", { name: "Zákazník Cé" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Upravit", exact: true }).first().click();
  const okno = page.getByRole("dialog").last();
  await okno.getByLabel(/^Jméno/).first().fill("Zákazník Cé upravený");
  await jdi({ page: "customers", openCustomerId: d.id });
  await page.waitForTimeout(300);
  await okno.getByRole("button", { name: /^Uložit/ }).first().click();
  await expect.poll(() => zapisy.filter((z) => z.url.includes("/customers")).length).toBeGreaterThan(0);
  const kZakaznikum = zapisy.filter((z) => z.url.includes("/customers"));
  expect(kZakaznikum.every((z) => z.url.includes(`id=eq.${String(c.id)}`))).toBe(true);
});
