import type { Page } from "@playwright/test";
import { SERVIS, type Tabulky } from "./mock/backend";
import { KAPITOLY } from "../src/lib/napovedaOdkazy";
import { PRUVODCI } from "../src/lib/pruvodci";
import { den, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad Nastavení: Settings.tsx a sekce, které přímo vykresluje (docs/PREKLAD.md). */
/** Průvodci a nápověda jsou zatím česky, jejich názvy se vypisují v „Nápověda a podpora“. */
const pruvodci = [...PRUVODCI.flatMap((p) => [p.nazev, p.popis]), ...KAPITOLY.map((k) => k.nazev)];
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const vypadek = new WeakMap<Page, Set<string>>();

function priprav(uprav?: (d: Tabulky) => void): Tabulky {
  const data = zakladniData();
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, cas_na_oprave: true, hodinova_sazba: 600 } }];
  uprav?.(data);
  return data;
}
async function server(page: Page): Promise<void> {
  const v = new Set<string>();
  vypadek.set(page, v);
  // Otázka v okně prohlížeče není v textech stránky, vypíše se proto dolů.
  await page.addInitScript(() => {
    window.confirm = (otazka) => {
      let e = document.getElementById("test-dotaz");
      if (!e) { e = document.createElement("div"); e.id = "test-dotaz"; e.style.cssText = "position:fixed;left:0;bottom:0;z-index:99999;background:#fff;color:#000"; document.body.append(e); }
      e.textContent = otazka ?? "";
      return true;
    };
  });
  await page.route(/\/(rest\/v1|functions\/v1)\//, (route) => {
    const req = route.request(), co = new URL(req.url()).pathname.replace(/^.*\/v1\//, "");
    if (req.method() !== "OPTIONS" && (v.has(co) || (v.has("zapis") && req.method() !== "GET")))
      return route.fulfill({ status: 400, headers: hlavicky, contentType: "application/json", body: JSON.stringify({ message: "service unavailable" }) });
    return route.fallback();
  });
}
const OBSAH = ".settings-obsah";
/** Otevře stránku a zapíše její začátek i konec; texty jsou celé v obou, snímek jen to, co je vidět. */
const stranka = async (s: Scena, sekce: string) => {
  await s.prejdi("settings", { subsection: sekce });
  await s.krok(sekce);
  const vyska = await s.page.locator(OBSAH).last().evaluate((e) => e.getBoundingClientRect().height);
  for (let i = 1; i * 800 < vyska && i < 5; i++) {
    await s.page.locator(OBSAH).last().evaluate((e, y) => { let p: HTMLElement | null = e as HTMLElement; while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement; p?.scrollBy(0, y); }, 700);
    await s.krok(`${sekce}-${i}`);
  }
};
const klik = async (s: Scena, co: string, i = 0) => { await s.page.locator(`${OBSAH} ${co}`).nth(i).click(); };
const PREVEDENO = `${OBSAH}, #test-dotaz, [role=dialog], [role=alert], [role=status]`;

prohlidka("nastaveni-aplikace", { data: () => priprav(), server, vlastni: pruvodci, prevedeno: PREVEDENO, nejmene: 20 }, async (s) => {
  const { page, krok } = s;
  await stranka(s, "profile_me");
  await stranka(s, "appearance_theme");
  await klik(s, "details > summary"); await krok("predvolby");
  await klik(s, "details button", 1); await krok("predvolba-vybrana");
  await klik(s, ".ui-segmented button", 2); await krok("rezim-system");
  await stranka(s, "appearance_modules");
  await stranka(s, "appearance_shortcuts");
  await stranka(s, "about_app");
  await stranka(s, "about_updates");
  await stranka(s, "about_help");
  await stranka(s, "appearance_ui");
  const rezimy = page.locator(`${OBSAH} button[role=radio]`).filter({ has: page.locator("div > div > div") });
  for (let i = 1; i < 6; i++) { await rezimy.nth(i).click(); await krok(`zobrazeni-${i}`); if (i === 4) {
    const skryt = page.locator(`${OBSAH} button[style*="danger-text"]`).first();
    await skryt.scrollIntoViewIfNeeded(); await skryt.click(); await krok("poradi-skryty");
    await klik(s, "[data-tour=settings-rucni-poradi] input"); await krok("rucni-poradi");
    await page.locator(`${OBSAH} .ui-btn`).filter({ visible: true }).last().click(); await krok("rucni-poradi-zrusit");
  } }
});

prohlidka("nastaveni-aplikace-zakazky", {
  data: () => priprav((d) => { for (const i of [3, 4]) d.tickets[i].deleted_at = den(-i, 9); d.tickets[4].title = null; }),
  server, vlastni: ["Zkušební stav"], prevedeno: PREVEDENO, nejmene: 15,
}, async (s) => {
  const { page, krok } = s;
  await stranka(s, "orders_statuses");
  const nazev = page.locator("[data-tour=settings-status-nazev] input");
  await nazev.fill("Zkušební stav");
  await klik(s, "[data-tour=settings-status-barva] button >> nth=-1"); await krok("status-vlastni-barva");
  await klik(s, "[data-tour=settings-status-pridat]"); await krok("status-pridany");
  const radek = page.locator("[data-tour=settings-statusy-seznam] .ui-btn");
  await radek.nth(6).click(); await page.waitForTimeout(900); await krok("status-uprava");
  await radek.nth(7).click(); await krok("status-smazat");
  await page.locator("[role=dialog] button").last().click(); await krok("status-smazan");
  for (const p of ["orders_filters", "orders_reklamace", "orders_prace", "orders_required_fields", "orders_tisk_dokumentu", "documents_sablony", "communication_chat", "orders_deleted"]) await stranka(s, p);
  vypadek.get(page)!.add("zapis");
  await s.prejdi("settings", { subsection: "orders_prace" });
  const sazba = page.locator("[data-tour=settings-prace-sazba] input");
  await sazba.fill("750"); await sazba.blur(); await krok("sazba-chyba");
  await s.prejdi("settings", { subsection: "orders_reklamace" });
  const zaruka = page.locator("[data-tour=settings-zaruka-firma] input");
  await zaruka.fill("7"); await zaruka.blur(); await krok("zaruka-chyba");
});

prohlidka("nastaveni-aplikace-firma", { data: () => priprav(), server, prevedeno: PREVEDENO, nejmene: 8 }, async (s) => {
  const { page, krok } = s;
  await stranka(s, "service_basic");
  await page.locator("[data-tour=settings-firma-nazev] input").fill("");
  await page.locator("[data-tour=settings-firma-ico] input").first().fill("123");
  await page.locator(`${OBSAH} .ui-btn--primary`).last().click(); await krok("firma-povinna-pole");
  await page.reload();
  await page.locator('[data-tour="orders-list"]').first().waitFor();
  await stranka(s, "service_contact");
  await stranka(s, "service_sms");
  await stranka(s, "communication_portal");
  await stranka(s, "communication_kontakty");
  vypadek.get(page)!.add("zapis");
  await s.prejdi("settings", { subsection: "communication_portal" });
  await klik(s, "input[type=checkbox]"); await page.waitForTimeout(700); await krok("portal-chyba");
});
