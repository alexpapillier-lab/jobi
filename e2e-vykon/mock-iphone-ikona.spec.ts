import { expect, test, type Page } from "@playwright/test";
import { pripojBackend, vytvorData } from "./mock/backend";

/** Ikonka v liště: je iPhone pro SMS připojený, nebo ho je potřeba probudit? */
async function otevri(page: Page, stav: () => unknown) {
  const data = vytvorData(5) as Record<string, Record<string, unknown>[]>;
  data.service_phone_numbers = [{ id: "efefefef-0000-4000-8000-000000000001", service_id: data.tickets[0].service_id, active: true, phone_number: "+420700000000" }];
  await pripojBackend(page, data as never, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  let dotazu = 0;
  await page.route("**/rest/v1/rpc/sms_telefony_stav*", async (r) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    dotazu++;
    return r.fulfill({ status: 200, headers: cors, body: JSON.stringify(stav()) });
  });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 20_000 });
  return () => dotazu;
}
const telefon = (z: Record<string, unknown> = {}) => ({ branch_id: null, pobocka: null, naposledy_at: new Date().toISOString(), pripraveno: true, online: true, ceka: 0, ...z });

test("servis bez telefonu ikonku nemá", async ({ page }) => {
  const dotazu = await otevri(page, () => []);
  await expect.poll(dotazu).toBeGreaterThan(0);
  await expect(page.getByTestId("iphone-stav")).toHaveCount(0);
});

test("připojený telefon je zelený, po odmlce řekne probudit a co udělat", async ({ page }) => {
  let stav = [telefon()];
  await otevri(page, () => stav);
  const ikona = page.getByTestId("iphone-stav");
  await expect(ikona).toHaveAccessibleName("SMS přes iPhone: iPhone připojen");
  stav = [telefon({ online: false, ceka: 2 })];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(ikona).toHaveAccessibleName("SMS přes iPhone: Probudit iPhone");
  await ikona.click();
  const okno = page.getByRole("dialog", { name: "SMS přes iPhone" });
  await expect(okno).toContainText("Otevřete v něm aplikaci Jobi SMS");
  await expect(okno).toContainText("Čeká na odeslání: 2");
  await okno.getByRole("button", { name: "Zavřít" }).click();
  await expect(okno).toHaveCount(0);
});

test("v nízkém okně ikonka nezmizí pod okrajem menu", async ({ page }) => {
  await page.setViewportSize({ width: 1211, height: 620 });
  await otevri(page, () => [telefon({ online: false })]);
  await expect(page.getByTestId("iphone-stav")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: process.env.SNIMEK ?? "test-results/ikona.png" });
});

test("na mobilu je ikonka pod Více", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await otevri(page, () => [telefon({ online: false })]);
  await page.getByRole("button", { name: "Více" }).click();
  await expect(page.getByTestId("iphone-stav")).toContainText("Probudit iPhone");
});

test("slabá baterie: oranžové „pozor“ s vysvětlením a údaji", async ({ page }) => {
  await otevri(page, () => [telefon({ zdravi: { rezim: "server", baterie: 15, nabijeni: false, usporny: true, oznameni: true, zvuk_chyba: false, duvod: null, verze: "1.0 (4)" } })]);
  const ikona = page.getByTestId("iphone-stav");
  await expect(ikona).toHaveAccessibleName("SMS přes iPhone: Zkontrolujte iPhone");
  await expect(ikona).toHaveAttribute("data-stav", "pozor");
  await ikona.click();
  const okno = page.getByRole("dialog", { name: "SMS přes iPhone" });
  await expect(okno).toContainText("Připojte ho k nabíječce.");
  await expect(okno).toContainText("režim nízké spotřeby, jinak");
  await expect(okno).toContainText("Baterie: asi 15 %");
  await page.screenshot({ path: "test-results/pozor.png" });
});

test("telefon, který nemůže posílat, řekne nahlášený důvod", async ({ page }) => {
  await otevri(page, () => [telefon({ pripraveno: false, zdravi: { rezim: "zvuk", baterie: 90, nabijeni: true, usporny: false, oznameni: true, zvuk_chyba: false, duvod: "sim", verze: "1.0 (4)" } })]);
  await expect(page.getByTestId("iphone-stav")).toHaveAttribute("data-stav", "problem");
  await page.getByTestId("iphone-stav").click();
  await expect(page.getByRole("dialog", { name: "SMS přes iPhone" })).toContainText("V telefonu není aktivní SIM karta.");
});
