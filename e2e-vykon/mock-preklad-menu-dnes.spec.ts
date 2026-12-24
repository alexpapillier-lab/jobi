import { expect } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData } from "./mock/preklad";

/** Překlad menu, spodní lišty, záhlaví a stránky Dnes (docs/PREKLAD.md). */
function priprav(): Tabulky {
  const data = zakladniData();
  const rez = (i: number, status: string, kdy: string | null) => ({
    id: `99999999-0000-4000-8000-00000000000${i}`, service_id: SERVIS, status, customer_name: `Rezervující ${i}`, customer_phone: "+420 777 000 00" + i,
    customer_email: `r${i}@example.test`, device_label: "iPhone 13", repair_name: "Výměna baterie", repair_id: null, repair_ids: null, model_name: null,
    price_estimate: 1490, duration_min: 90, note: null, preferred_at: kdy, ticket_id: null, created_at: den(-2, 8 + i), oznameni: [], historie: [],
  });
  data.bookings = [rez(1, "new", den(0, 14)), rez(2, "confirmed", den(0, 15)), rez(3, "new", den(2, 9)), rez(4, "new", null)];
  const obj = (i: number, stav: string, dopravce: string) => ({
    id: `88888888-0000-4000-8000-00000000000${i}`, service_id: SERVIS, branch_id: null, externi_cislo: `W10${i}`, stav, zdroj: "formular",
    zakaznik_jmeno: `Objednávající ${i}`, zakaznik_telefon: "+420 777 111 00" + i, zakaznik_email: `o${i}@example.test`, zarizeni: "iPhone 12", popis_zavady: "Nejde zapnout",
    pozadovana_oprava: null, doprava: { zpusob: "zasilka", dopravce, cislo_zasilky: `Z12345${i}` }, zpusob_dopravy: "zasilka", dopravce, cislo_zasilky: `Z12345${i}`,
    ticket_id: null, claim_id: null, created_at: den(-1, 8 + i), updated_at: den(-1, 8 + i), souhlasy: null, prilohy: [], poznamka: null,
  });
  data.web_objednavky = [obj(1, "dorazilo", "zasilkovna"), obj(2, "na_ceste", "ppl"), obj(3, "nova", "dpd")];
  data.tickets.filter((t) => t.status === "in_progress").slice(0, 2).forEach((t) => { t.quote_status = "sent"; });
  data.tickets.filter((t) => t.status === "waiting_parts").slice(0, 2).forEach((t) => { t.status_changed_at = den(-45, 9); });
  data.service_settings = [{ service_id: SERVIS, config: { prirazovaniTechniku: true, assignTechnicians: true } }];
  return data;
}

// Banner s novinkami a panely nápovědy, SMS a chatu patří do dalších částí.
const MENU = 'nav:not([aria-label="Kroky příjmu"]),aside,[data-tour="page-dnes"]';

prohlidka("menu-dnes", { data: priprav, prevedeno: MENU, app: { dnesVNavigaci: true }, nejmene: 6 }, async ({ page, zarizeni, krok, zkus, prejdi }) => {
  await prejdi("dnes");
  await page.locator('[data-tour="dnes-po-terminu"] .dnes-radek').first().waitFor({ timeout: 30_000 });
  await krok("dnes");
  await page.locator('[data-tour="dnes-rozsah"] button').last().click();
  await krok("dnes-tym");
  // Dole na stránce: další karty.
  await page.locator('[data-tour="dnes-chat"], [data-tour="dnes-zakaznik"]').last().scrollIntoViewIfNeeded();
  await krok("dnes-dole");
  if (zarizeni === "pocitac") {
    await page.locator('[data-tour="sidebar-nav-orders"]').first().hover();
    await krok("lista-rozbalena");
    const ucet = page.locator("aside button[aria-expanded], aside button[aria-haspopup]");
    expect(await ucet.count()).toBeGreaterThan(0);
    await ucet.last().click();
    await krok("ucet");
    await page.keyboard.press("Escape");
    await page.mouse.click(900, 20);
    await page.keyboard.press("Shift+?");
    await krok("zkratky");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+k");
    await krok("hledat");
    await page.keyboard.press("Escape");
  } else {
    await page.locator('[data-bottom-nav] button').last().click();
    await krok("vice");
    if (await zkus("[data-radek-servis][aria-expanded]")) await krok("vice-servisy");
    // Otevřený panel překrývá i lištu; zavře se klepnutím vedle.
    await page.mouse.click(195, 30);
  }
  for (const s of ["customers", "orders", "devices"]) { await prejdi(s); await krok(`stranka-${s}`); }
});
