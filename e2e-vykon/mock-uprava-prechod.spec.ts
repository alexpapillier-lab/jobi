import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Rozepsaná úprava zakázky A se po přechodu rovnou na B nesmí uložit k B. */
async function priprav(page: Page) {
  const data = vytvorData(20) as Record<string, Record<string, unknown>[]>;
  const [a, b] = data.tickets;
  Object.assign(a, { status: "in_progress", code: "ZKA0001", customer_name: "Zákazník Á" });
  Object.assign(b, { status: "in_progress", code: "ZKB0002", customer_name: "Zákazník Bé" });
  const [c, d] = data.warranty_claims;
  Object.assign(c, { status: "received", code: "R26000901", customer_id: null, customer_name: "Reklamující Cé" });
  Object.assign(d, { status: "received", code: "R26000902", customer_id: null, customer_name: "Reklamující Dé" });
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  const zapisy: { url: string; telo: Record<string, unknown> }[] = [];
  page.on("request", (r) => { if (r.method() === "PATCH" && r.url().includes("/rest/v1/tickets")) zapisy.push({ url: r.url(), telo: r.postDataJSON() }); });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  const jdi = (detail: object) => page.evaluate((x) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: { page: "orders", ...x } })), detail);
  return {
    a, b, c, d, zapisy, detail: page.locator(".zk-detail").first(),
    otevri: (id: unknown) => jdi({ openTicketId: id }), otevriReklamaci: (id: unknown) => jdi({ openClaimId: id }),
  };
}

test("úprava jedné zakázky se nezapíše do druhé", async ({ page }) => {
  const { a, b, zapisy, detail, otevri } = await priprav(page);
  await otevri(b.id);
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await otevri(a.id);
  await expect(detail.getByText("ZKA0001").first()).toBeVisible();
  await page.locator('[data-tour="detail-upravit"]').click();
  await detail.locator('input[value="Zákazník Á"]').first().fill("Zákazník Á upravený");
  await otevri(b.id);
  await expect(page.getByText("Máte neuložené změny. Uložte nebo zrušte úpravy.").first()).toBeVisible();
  await expect(detail.getByText("ZKA0001").first()).toBeVisible();
  await expect(detail.locator('input[value="Zákazník Á upravený"]').first()).toBeVisible();
  await detail.getByRole("button", { name: "Uložit", exact: true }).first().click();
  await expect.poll(() => zapisy.length).toBeGreaterThan(0);
  expect(zapisy.every((z) => z.url.includes(`id=eq.${String(a.id)}`))).toBe(true);
  expect(zapisy[0].telo.customer_name).toBe("Zákazník Á upravený");
});

/** Nepřepsaný formulář přechodu nebrání, ale nezůstane otevřený nad jinou zakázkou. */
test("otevřený formulář beze změny se při přechodu zavře", async ({ page }) => {
  const { a, b, detail, otevri } = await priprav(page);
  await otevri(a.id);
  await expect(detail.getByText("ZKA0001").first()).toBeVisible();
  await page.locator('[data-tour="detail-upravit"]').click();
  await expect(detail.getByText("Upravit zakázku").first()).toBeVisible();
  await otevri(b.id);
  await expect(detail.getByText("ZKB0002").first()).toBeVisible();
  await expect(detail.getByText("Upravit zakázku")).toHaveCount(0);
});

test("úprava jedné reklamace se nezapíše do druhé", async ({ page }) => {
  const { c, d, detail, otevriReklamaci } = await priprav(page);
  await otevriReklamaci(d.id);
  await expect(detail.getByText("R26000902").first()).toBeVisible();
  await otevriReklamaci(c.id);
  await expect(detail.getByText("R26000901").first()).toBeVisible();
  await detail.getByRole("button", { name: "Upravit", exact: true }).first().click();
  await detail.locator('input[value="Reklamující Cé"]').first().fill("Reklamující Cé upravený");
  await otevriReklamaci(d.id);
  await expect(page.getByText("Máte neuložené změny. Uložte nebo zrušte úpravy.").first()).toBeVisible();
  await expect(detail.getByText("R26000901").first()).toBeVisible();
  await expect(detail.locator('input[value="Reklamující Cé upravený"]').first()).toBeVisible();
});
