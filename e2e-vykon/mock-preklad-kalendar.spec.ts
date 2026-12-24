import { expect } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad Kalendáře: všechny stavy obrazovky (docs/PREKLAD.md, mock/preklad.ts). */
function priprav(): Tabulky {
  const data = zakladniData();
  const rez = (i: number, status: string, kdy: string | null, dalsi: Record<string, unknown> = {}) => ({
    id: `99999999-0000-4000-8000-00000000000${i}`, service_id: SERVIS, status, customer_name: `Rezervující ${i}`, customer_phone: "+420 777 000 00" + i,
    customer_email: `r${i}@example.test`, device_label: "iPhone 13", repair_name: "Výměna baterie", repair_id: null, repair_ids: null, model_name: null,
    price_estimate: 1490, duration_min: 90, note: null, preferred_at: kdy, ticket_id: null, created_at: den(-2, 8 + i), oznameni: [], historie: [], ...dalsi,
  });
  data.bookings = [
    rez(1, "new", den(0, 14)), rez(2, "new", den(0, 14, 30), { duration_min: 45, customer_email: null }), rez(3, "confirmed", den(1, 9)),
    rez(4, "new", den(-1, 9)), rez(5, "new", null), rez(6, "converted", den(-3, 9), { ticket_id: data.tickets[0].id }), rez(7, "cancelled", den(-3, 10)),
  ];
  data.service_settings = [{ service_id: SERVIS, config: { prirazovaniTechniku: true, assignTechnicians: true } }];
  return data;
}

prohlidka("kalendar", { data: priprav, prevedeno: '[data-testid="kalendar"],[role="dialog"]', nejmene: 13 }, async ({ page, vzhled, zarizeni, krok, zkus, prejdi }) => {
  await prejdi("calendar");
  const kal = page.getByTestId("kalendar");
  await kal.locator("[data-agenda-row]").first().waitFor({ timeout: 30_000 });
  await krok("agenda");
  if (await zkus("[data-agenda-group-toggle]")) { await page.locator('[data-skupina="none"]').scrollIntoViewIfNeeded(); await krok("agenda-bez-terminu"); await zkus("[data-agenda-group-toggle]"); }
  expect(await zkus('[data-tour="calendar-filtr"]')).toBe(true);
  await krok("filtr");
  await page.keyboard.press("Escape");
  expect(await zkus('[data-tour="calendar-zmenit-termin"]')).toBe(true);
  await krok("zmena-terminu");
  await page.keyboard.press("Escape");
  const pruh = page.locator(".kl-pruh__hlava");
  if (await pruh.count() && (await pruh.getAttribute("aria-expanded")) === "false") await pruh.click();
  await krok("rezervace");
  const vyrizene = page.locator(".kl-box__hlava .kl-vpravo button, .kl-rez__paticka button").first();
  if (await vyrizene.count()) { await vyrizene.click(); await krok("rezervace-vyrizene"); }
  const akce = page.locator('[data-rezervace="99999999-0000-4000-8000-000000000001"] .kl-rez__akce button');
  expect(await akce.count()).toBe(4);
  for (const [i, n] of [[1, "potvrdit"], [2, "presunout"], [3, "zrusit"]] as const) {
    await akce.nth(i).click();
    await krok(`rezervace-${n}`);
    if (n !== "zrusit") await page.keyboard.press("Escape");
  }
  // Zrušení bez zprávy zákazníkovi → hláška v rohu.
  await page.locator('[role="dialog"] input[type="checkbox"]').first().uncheck();
  await page.locator('[role="dialog"] button').last().click();
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await krok("rezervace-hlaska");
  await page.locator('[data-tour="calendar-pohled-osa"]').click();
  const meritka = page.locator('[data-tour="calendar-meritko"] button');
  for (const [i, n] of ["den", "tyden", "mesic"].entries()) { if (await meritka.count()) await meritka.nth(i).click(); await krok(`osa-${n}`); }
  if (await meritka.count()) await meritka.nth(1).click();
  if (await zkus("[data-osa-po-dnech]")) {
    for (const [i, n] of ["den", "tyden", "mesic"].entries()) { await meritka.nth(i).click(); await krok(`dny-${n}`); }
    await meritka.nth(1).click();
    await zkus("[data-osa-po-dnech]");
  }
  const seskupit = page.locator(".kl-hlava__r2 button[aria-pressed]").last();
  if (zarizeni === "pocitac") { await seskupit.click(); await krok("osa-druha-volba"); await seskupit.click(); }
  if (vzhled === "stary" && zarizeni === "pocitac") {
    const pruhy = kal.locator("button[aria-label*='ZK1']");
    if (await pruhy.count()) { await pruhy.first().hover(); await krok("osa-bublina"); await page.mouse.move(5, 5); }
  }
  await page.locator('[data-tour="calendar-pohled-agenda"]').click();
  const hledat = kal.locator('input[type="search"]');
  if (!(await hledat.count())) await kal.locator(".kl-hlava__akce button.kl-ikona").first().click();
  await kal.locator('input[type="search"]').fill("qqqqq");
  // Psaní do pole stránku někdy odroluje a někdy ne; snímek má být pokaždé stejný.
  await page.evaluate(() => { for (const e of document.querySelectorAll("*")) if (e.scrollTop) e.scrollTop = 0; });
  await krok("nic-nenalezeno");
});
