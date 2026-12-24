import { expect, test, type Page } from "@playwright/test";
import { SERVIS, pripojBackend, vytvorData } from "./mock/backend";

/** Obnovení nebo zavření karty nesmí bez dotazu zahodit rozepsaný formulář – a bez změny se ptát nesmí. */
test.describe.configure({ mode: "parallel" });

async function start(page: Page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const data = vytvorData(20);
  data.service_settings = [{ service_id: SERVIS, config: { abbreviation: "VS" } }];
  await pripojBackend(page, data, { dotazu: 0, bajtu: 0, podleCesty: new Map(), osa: [] });
  await page.goto("/");
  await page.locator('input[type="email"]').first().fill("vykon@jobi.test");
  await page.locator('input[type="password"]').first().fill("x");
  await page.getByRole("button", { name: "Přihlásit se", exact: true }).click();
  await page.locator('[data-tour="orders-list"]').waitFor({ timeout: 30_000 });
  return data;
}
const jdi = (page: Page, detail: object) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:navigate", { detail: d })), detail);
/** Zeptal by se prohlížeč? Událost se jen vyzkouší, stránka zůstane. */
const zeptaSe = (page: Page) => page.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });

test("Úprava zakázky", async ({ page }) => {
  const data = await start(page);
  await jdi(page, { page: "orders", openTicketId: (data.tickets[0] as { id: string }).id });
  const detail = page.locator(".zk-detail");
  await detail.getByRole("button", { name: "Upravit", exact: true }).first().click();
  const jmeno = detail.locator('input[type="text"], input:not([type])').first();
  await expect(jmeno).toBeVisible();
  await page.waitForTimeout(500);
  expect(await zeptaSe(page)).toBe(false);
  await jmeno.fill("Rozepsaná změna");
  expect(await zeptaSe(page)).toBe(true);
  await detail.getByRole("button", { name: "Zrušit", exact: true }).first().click();
  await expect.poll(() => zeptaSe(page)).toBe(false);
});

test("Údaje firmy v Nastavení", async ({ page }) => {
  await start(page);
  await jdi(page, { page: "settings", subsection: "service_basic" });
  const nazev = page.locator('[data-tour="settings-firma-nazev"] input, input[data-tour="settings-firma-nazev"]').first();
  await expect(nazev).toBeVisible();
  await page.waitForTimeout(800);
  expect(await zeptaSe(page)).toBe(false);
  await nazev.fill("Rozepsaný název");
  expect(await zeptaSe(page)).toBe(true);
});

test("Přihlášení jiného člověka v druhé kartě obnoví stránku i nad rozepsanou úpravou, bez dotazu", async ({ page }) => {
  await start(page);
  await jdi(page, { page: "settings", subsection: "service_basic" });
  const nazev = page.locator('[data-tour="settings-firma-nazev"] input, input[data-tour="settings-firma-nazev"]').first();
  await expect(nazev).toBeVisible();
  await page.waitForTimeout(800);
  await nazev.fill("Rozepsaný název");
  expect(await zeptaSe(page)).toBe(true);
  // „Zůstat na stránce“ by nechalo na obrazovce data předchozího člověka.
  const dotazy: string[] = [];
  page.on("dialog", (d) => { dotazy.push(d.type()); void d.dismiss(); });
  const nacteni = page.waitForEvent("load", { timeout: 15_000 });
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /auth-token$/.test(k))!;
    const relace = JSON.parse(localStorage.getItem(key)!);
    relace.user = { ...relace.user, id: "cccccccc-0000-4000-8000-000000000001" };
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: JSON.stringify(relace) }));
  });
  await nacteni;
  expect(dotazy).toEqual([]);
});
