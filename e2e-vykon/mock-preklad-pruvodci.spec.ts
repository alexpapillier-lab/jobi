import { expect, type Page } from "@playwright/test";
import napoveda from "../web/napoveda/index.json" with { type: "json" };
import { PRUVODCI } from "../src/lib/pruvodci";
import { SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, klik, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Průvodci aplikací, panel nápovědy pod otazníkem a oznámení od Jobi (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
/** Bublina nového vzhledu a karta starého: obě jsou v nejvyšší vrstvě nad dialogy. */
const BUBLINA = 'body > div[style*="z-index: 10500"]';
/** Místně se porovnává každý krok; v CI stačí začátek a konec průvodce (texty hlídá i kontrola slovníku). */
const VSE = !!process.env.PREKLAD_OTISK;

function priprav(): Tabulky {
  const data = zakladniData();
  for (const module of ["tym", "vice_ico", "web_formulare", "api_catalog", "api_inventory", "dostupnost_souhrn"])
    data.service_entitlements.push({ service_id: SERVIS, module, active: true, valid_until: null, quota: null });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: {
    onboarding_hidden: true, cas_na_oprave: true, hodinova_sazba: 600, zasilky: true, chat: true,
    rezervace: { zapnuto: true }, odmeny: { pravidla: [{ id: "p1", nazev: "čištění", typ: "castka", hodnota: 100, komu: "pridal", aktivni: true }], vNavigaci: true },
  } }];
  data.service_phone_numbers = [{ id: "tel", service_id: SERVIS, active: true, phone_number: "+420777000111" }];
  return data;
}
/** Co už uživatel zná. Bez toho by aplikace ohlásila jako novinku každého průvodce, kterému se modul načte později. */
const znaPruvodce = (page: Page, krome: string[] = [], neprosle: string[] = []) => page.addInitScript(
  ([klic, stav]) => { if (window === window.top && !localStorage.getItem(klic)) localStorage.setItem(klic, stav); },
  [`jobsheet_pruvodci_v1:${UZIVATEL}`, JSON.stringify({ dostupneDrive: PRUVODCI.map((p) => p.id).filter((id) => !krome.includes(id)), posledniKontrola: "2026-12-08", videno: {}, neprosle })] as const);
const spust = (page: Page, id: string, krok = 0) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("jobsheet:pruvodce", { detail: d })), { id, krok });

/** Bez modulů a stránek, které falešný servis nemá, se průvodce neukáže – ty hlídá aspoň slovník. */
const NEDOSTUPNE = new Set(["provize"]);
const skupiny = Array.from({ length: 8 }, (_, i) => PRUVODCI.filter((p) => !NEDOSTUPNE.has(p.id)).filter((_p, j) => j % 8 === i));
skupiny.forEach((skupina, i) => {
  prohlidka(`pruvodci-${i + 1}`, { data: priprav, server: (page) => znaPruvodce(page), prevedeno: BUBLINA, nejmene: skupina.length, vlastni: ["Česká pošta", "Zásilkovna"] }, async ({ page, krok, vzhled, zarizeni }) => {
    const bublina = page.locator(BUBLINA);
    const cely = VSE && (vzhled === "novy") === (zarizeni === "telefon");
    for (const p of skupina) {
      for (let k = 0; k < p.kroky.length; k++) {
        if (!cely && k > 0 && k < p.kroky.length - 1) continue;
        await spust(page, p.id, k);
        await expect(bublina.locator("h3"), `${p.id} ${k}`).toHaveCount(1);
        await page.waitForTimeout(700);
        await krok(`${p.id}-${k + 1}`);
      }
      // Okno, které průvodce otevřel, by zakrylo další; stejně ho člověk zavře sám.
      await klik(bublina.locator("button").filter({ hasText: "×" }));
      for (let n = 0; n < 3 && (await page.locator('[role="dialog"]').filter({ visible: true }).count()); n++) await page.keyboard.press("Escape");
    }
  });
});

const PANEL = '[role="dialog"]:has(input[type="search"])';
const HLASKY = "[data-hlasky]";
/** Články na webu jsou jen česky a panel to anglicky říká. */
const navody = napoveda.clanky.flatMap((c) => [c.nazev, c.shrnuti, ...c.sekce.map((s) => s.nadpis)].filter(Boolean));
const oznameni = [
  { id: "o1", typ: "udrzba", nazev: "Výpadek v noci", text: "V sobotu od 22:00 do 23:00.", odkaz: "https://appjobi.com/novinky", zobrazit_od: den(-1, 8), zobrazit_do: den(3, 8) },
  { id: "o2", typ: "novinka", nazev: "Nový kalendář", text: "Termíny na jednom místě.", odkaz: null, zobrazit_od: den(-2, 8), zobrazit_do: den(3, 8) },
  { id: "o3", typ: "zmena", nazev: "Nové podmínky", text: "Platí od ledna.", odkaz: null, zobrazit_od: den(-3, 8), zobrazit_do: den(3, 8) },
];
async function server(page: Page): Promise<void> {
  await page.route("**/rest/v1/rpc/oznameni_pro_servis", (r) => r.fulfill({ status: 200, headers: hlavicky, contentType: "application/json", body: JSON.stringify(oznameni) }));
  // Statistiky se zpřístupnily teď, zbylé dvě novinky čekají od minula.
  await znaPruvodce(page, ["statistiky"], ["odmeny", "sklad"]);
}
/** Otazník je na počítači v liště, na telefonu v nabídce Více. */
async function otevri(s: Scena): Promise<void> {
  if (s.zarizeni === "pocitac") await klik(s.page.locator("[data-tour=sidebar-help]").filter({ visible: true }).first());
  else {
    await klik(s.page.locator("[data-bottom-nav] button").last());
    await klik(s.page.locator("[data-oznameni-tlacitko] + button").filter({ visible: true }));
  }
  await s.page.locator(PANEL).waitFor();
  await s.page.waitForTimeout(500);
}
prohlidka("napoveda-panel", {
  data: priprav, server, nejmene: 11, prevedeno: `${PANEL}, ${HLASKY}, [role=region]`,
  // Návody na webu jsou česky, v panelu se ukazují pod svým názvem; oznámení píše Jobi.
  vlastni: [...oznameni.flatMap((o) => [o.nazev, o.text]), ...navody],
}, async (s) => {
  const { page, krok, prejdi } = s;
  await krok("oznameni");
  await page.locator('[role="region"] [role="status"] button').first().click(); await krok("oznameni-dalsi");
  await otevri(s); await krok("panel");
  const pole = page.locator(`${PANEL} input[type="search"]`);
  await pole.fill("a4"); await krok("hledani-slovo");
  await pole.fill("jobi web"); await krok("hledani-navody");
  await page.context().setOffline(true); await page.waitForTimeout(200); await krok("hledani-offline");
  await pole.fill(""); await krok("panel-offline");
  await page.context().setOffline(false);
  await pole.fill("xyzneexistuje"); await krok("hledani-nic");
  await pole.fill("");
  await page.locator(`${PANEL} button`).filter({ hasText: "×" }).first().click(); await krok("novinka-zavrena");
  await page.keyboard.press("Escape");
  await prejdi("settings", { subsection: "service_api" });
  await otevri(s); await krok("panel-nastaveni");
  await page.locator(`${PANEL} button`).filter({ visible: true }).last().click(); await page.waitForTimeout(600); await krok("vsichni-pruvodci");
  // Odložený průvodce: krok si pamatuje Oznámení.
  await spust(page, "sklad", 2); await page.locator(BUBLINA).waitFor(); await page.waitForTimeout(500); await krok("prerusit");
  await page.locator(`${BUBLINA} .pv-bublina__pozdeji, ${BUBLINA} [data-pruvodce-pozdeji]`).click(); await page.waitForTimeout(300); await krok("prerusen");
});
