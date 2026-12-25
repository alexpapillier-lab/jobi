import type { Page } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData, TECHNIK2, type Scena } from "./mock/preklad";
import { SABLONY, VYCHOZI_KONTROLY } from "../supabase/functions/_shared/obory";
import { PRIPOMINKY_VYCHOZI } from "../supabase/functions/_shared/pripominky";
import { getDefaultDeviceOptions } from "../src/lib/deviceOptions";

/** Překlad Nastavení: sekce kolem zakázek a zařízení (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
type Radek = Record<string, unknown>;

const typ = (id: string, nazev: string, pole: Radek[], dalsi: Radek = {}): Radek => ({ id, nazev, pole, ...dalsi });
const pole = (id: string, nazev: string, typPole: string, dalsi: Radek = {}): Radek => ({ id, nazev, typ: typPole, viditelnost: { portal: false, zakazkovyList: true, protokol: true }, ...dalsi });

const plne = (): Radek => ({
  onboarding_hidden: true, zasilky: true, zasilky_postup: true, zasilky_filtr: true, zasilky_portal: true, zasilky_stavy_domu: ["done"], zasilky_upozorneni_dni: 3,
  rezervace: { zapnuto: true, dny: [1, 2, 3, 5], od: "09:00", do: "17:00", krokMin: 30, svatky: true, pripominka: true, pripominkaSms: true, uvod: "", zavreno: [{ od: "2026-12-01", do: "2026-12-01" }, { od: "2026-12-24", do: "2027-01-02" }] },
  kontrolniSeznamy: [{ id: "a", nazev: "Naše kola", klicovaSlova: [], polozky: ["Brzdy"] }, { id: "b", nazev: "Naše telefony", klicovaSlova: ["iphone"], polozky: ["Displej", "Zvuk", "Kamera", "Port", "Tlak"] }],
  handoffOptions: { receiveMethods: ["Na pobočce", "Poštou"], returnMethods: ["Na pobočce"] },
  deviceOptions: { deviceConditions: ["Prasklý displej"], deviceAccessories: ["Kabel"] },
  typyZarizeni: [
    typ("kolo", "Naše kolo", [
      pole("ram", "Číslo rámu", "text", { povinne: true }),
      pole("najeto", "Najeto", "cislo", { jednotka: "km" }),
      pole("pohon", "Pohon", "vyber", { moznosti: ["Řetěz", "Řemen"] }),
      pole("zaruka", "Záruka výrobce", "ano_ne"),
      pole("do_kdy", "Záruka platí", "datum", { kdyz: { pole: "zaruka", je: "ano" } }),
      pole("kod", "Kód zámku", "text", { citlive: true, kdyz: { pole: "pohon", je: "Řemen" } }),
      pole("stare", "Staré pole", "text", { archivovano: true }),
    ], { skrytImei: true, serioveCislo: "Číslo rámu", kontrolaId: "a", stavPriPrijmu: ["Špinavé"], prislusenstvi: ["Zámek"], napovedaOprava: "Seřízení" }),
    typ("pracka", "Naše pračka", [pole("kod", "Chybový kód", "text")]),
    typ("hodinky", "Naše hodinky", []),
    typ("fax", "Starý fax", [], { archivovano: true }),
  ],
  nahradniZarizeni: [
    { id: "n1", nazev: "iPhone SE černý", seriove: "SN1", prislusenstvi: "Kryt", kauce: 1500, branchId: POBOCKA, historie: [
      { akce: "pridano", kdy: den(-90, 9), kdo: UZIVATEL, branchId: BRNO }, { akce: "presun", kdy: den(-40, 9), kdo: TECHNIK2, branchId: undefined },
      { akce: "presun", kdy: den(-30, 9), kdo: "99999999-9999-4999-8999-999999999999", branchId: "99999999-0000-4000-8000-000000000001" }, { akce: "presun", kdy: den(-20, 9), jmeno: "Petr Bývalý", branchId: POBOCKA }] },
    { id: "n2", nazev: "Kolo na půjčení" },
    { id: "n_lz4x2k00", nazev: "Lenovo T480", branchId: "99999999-0000-4000-8000-000000000001" },
  ],
  dni_ve_stavu: { stavy: ["done", "received"], dni: 1, dni_podle_stavu: { done: 5, received: 1 } },
  prednastavene_slevy: [{ id: "s1", typ: "percentage", hodnota: 10, nazev: "Věrný zákazník" }, { id: "s2", typ: "amount", hodnota: 200 }],
  skryte_sekce_detailu: ["portal"],
  pripominkyServisu: { zapnuto: true, intervalMesicu: 6, kanal: "sms", text: "Přijďte na servis.", predmet: "Servis kola", casovaZona: "America/New_York" },
  obory: [{ obor: "kola", verze: 0, pouzito: "2026-03-05T10:00:00Z" }, { obor: "elektronika", verze: 1, pouzito: "" }],
});

function priprav(config: Radek, pobocek = 2): Tabulky {
  const data = zakladniData();
  if (pobocek > 1) data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, address_city: "Brno", created_at: "2025-02-01T00:00:00Z" });
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config }];
  const zakazka = (i: number) => ({ code: data.tickets[i].code, title: null, device_label: i === 2 ? null : `Kolo ${i}`, customer_name: i === 1 ? null : "Karel Horák" });
  const prip = (i: number, stav: string, datum: string, dalsi: Radek = {}): Radek => ({ id: `p${i}`, service_id: SERVIS, ticket_id: data.tickets[i].id, datum, kanal: i % 2 ? "email" : "sms", text: "", stav, detail: null, odeslano_at: null, updated_at: den(-i, 9), tickets: zakazka(i), ...dalsi });
  data.pripominky_servisu = [
    prip(0, "planovano", "2027-01-12"), prip(1, "planovano", "2027-02-01"), prip(2, "odesila", "2026-12-09"),
    prip(3, "odeslano", "2026-11-02"), prip(4, "preskoceno", "2026-10-02", { detail: "Bez souhlasu" }), prip(5, "chyba", "2026-09-02"),
  ];
  return data;
}

type Rizeni = { vypadek: Set<string>; konflikt: boolean };
const rizeni = new WeakMap<Page, Rizeni>();
const hlavicky = { "access-control-allow-origin": "*" };

async function server(page: Page, data: Tabulky): Promise<void> {
  const r: Rizeni = { vypadek: new Set(), konflikt: false };
  rizeni.set(page, r);
  // Okno prohlížeče s otázkou není v textech stránky; otázka se proto vypíše dolů.
  await page.addInitScript(() => {
    window.prompt = (otazka) => {
      let e = document.getElementById("test-dotaz");
      if (!e) { e = document.createElement("div"); e.id = "test-dotaz"; e.style.cssText = "position:fixed;left:0;bottom:0;z-index:99999;background:#fff;color:#000"; document.body.append(e); }
      e.textContent = otazka ?? "";
      return "Zkouška ěš";
    };
  });
  await page.route(/\/rest\/v1\/(service_settings|tickets|pripominky_servisu|rpc\/(update_service_settings|nastaveni_otisk|obor_pridat|pripominka_\w+))(\?|$)/, (route) => {
    const req = route.request(), u = new URL(req.url()), co = u.pathname.split("/").pop()!;
    if (req.method() === "OPTIONS") return route.fallback();
    if (r.vypadek.has(co)) return route.fulfill({ status: 400, headers: hlavicky, contentType: "application/json", body: JSON.stringify({ message: "service unavailable" }) });
    const config = data.service_settings[0].config as Radek;
    if (co === "nastaveni_otisk") return route.fulfill({ headers: hlavicky, json: [{ config, otisk: "1", klice_stavu: ["received"] }] });
    if (co === "obor_pridat" && r.konflikt) return route.fulfill({ status: 409, headers: hlavicky, json: { code: "PT409", message: "KONFLIKT" } });
    if (co === "pripominky_servisu" && req.method() === "GET" && u.search.includes("tickets")) {
      const vyrizene = u.search.includes("odeslano%2C") || u.search.includes("odeslano,") || u.search.includes("preskoceno");
      return route.fulfill({ headers: hlavicky, json: data.pripominky_servisu.filter((p) => ["planovano", "odesila"].includes(p.stav as string) !== vyrizene) });
    }
    if (co === "tickets" && decodeURIComponent(u.search).includes("loaner->>katalogId")) {
      const id = /katalogId=eq\.(\w+)/.exec(decodeURIComponent(u.search))?.[1];
      const pujceni = (i: number, l: Radek, dalsi: Radek = {}) => ({ id: data.tickets[i].id, code: data.tickets[i].code, customer_name: "Karel Horák", loaner: { nazev: "x", katalogId: "n1", ...l }, ...dalsi });
      const vse = [
        pujceni(1, { pujceno: "2026-12-02", pujcil: UZIVATEL, kauce: 1500 }),
        pujceni(2, { pujceno: "2026-10-02", vraceno: "2026-10-09", pujcil: TECHNIK2, prevzal: "99999999-9999-4999-8999-999999999999" }, { code: null, customer_name: null }),
        pujceni(3, { pujceno: "2026-09-02", vraceno: "2026-09-04" }),
      ];
      return route.fulfill({ headers: hlavicky, json: id ? (id === "n1" ? vse : []) : vse.slice(0, 1) });
    }
    return route.fallback();
  });
}

const OBOROVE: string[] = [];
const seber = (v: unknown, klic = ""): void => {
  if (typeof v === "string") { if (klic !== "popis" && v.length > 1) OBOROVE.push(v, ...v.split("\n")); }
  else if (Array.isArray(v)) v.forEach((x) => seber(x));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) seber(x, k);
};
// Obsah šablon oborů se ukládá do nastavení servisu, takže zůstává v jeho jazyce. Názvy oborů ne.
for (const s of Object.values(SABLONY)) seber({ ...s, nazev: "", popis: "" });
seber(VYCHOZI_KONTROLY); seber(getDefaultDeviceOptions());
const vlastni = [...OBOROVE, PRIPOMINKY_VYCHOZI.text, PRIPOMINKY_VYCHOZI.predmet, "Nová šablona", "Základní funkce zařízení", "Petr Bývalý", "Bez souhlasu", "Zkouška ěš", "Na pobočce", "Poštou", "Společný stav"];

const PREVEDENO = ".settings-obsah > .ui-card:not(:has([data-tour=settings-povinny-telefon])), .settings-obsah > div > .ui-card, .nast-vypadek, [role=dialog], [role=alertdialog], [data-hlasky], #test-dotaz";
const bezHlasek = async ({ page, zkus }: Scena) => { while (await zkus("[data-hlasky] [title]")) await page.waitForTimeout(300); };
const otevri = async (s: Scena, sekce: string) => { await bezHlasek(s); await s.prejdi("settings", { subsection: sekce }); await s.page.waitForTimeout(300); };
/** Krok a hned další snímky níž, když se sekce nevejde na obrazovku. */
const cely = async (s: Scena, nazev: string) => {
  await s.krok(nazev);
  const karta = s.page.locator(".settings-obsah .ui-card").last();
  await karta.evaluate((e) => e.scrollIntoView({ block: "end" }));
  await s.krok(`${nazev}-dole`);
};
const obsah = (s: Scena) => s.page.locator(".settings-obsah");

prohlidka("nastaveni-zakazky", { data: () => priprav(plne()), server, prevedeno: PREVEDENO, vlastni, nejmene: 45 }, async (s) => {
  const { page, krok } = s;
  const r = rizeni.get(page)!;

  await otevri(s, "orders_rezervace");
  await cely(s, "rezervace");
  await page.locator(".settings-obsah details, .settings-obsah [aria-expanded]").last().click();
  await cely(s, "rezervace-pro-webare");
  const datum = page.locator("[data-tour=settings-rezervace-zavreno] input[type=date]");
  await datum.first().fill("2027-02-01"); await datum.last().fill("2029-02-01");
  await page.locator("[data-tour=settings-rezervace-zavreno] button").last().click();
  await krok("rezervace-dlouhe-obdobi");
  await bezHlasek(s);
  await page.locator("[data-tour=settings-rezervace-kod] button").click();
  await krok("rezervace-kopie");
  await bezHlasek(s);
  await page.locator("[data-tour=settings-rezervace-hodiny] input").first().fill("18:00");
  await krok("rezervace-spatny-cas");
  r.vypadek.add("update_service_settings");
  for (let i = 0; i < 4; i++) await page.locator("[data-tour=settings-rezervace-dny] button[aria-pressed=true]").first().click();
  await krok("rezervace-zadny-den");
  r.vypadek.clear();

  await otevri(s, "orders_required_fields");
  await cely(s, "souhlasy");
  for (const i of [0, 1, 2]) {
    const c = obsah(s).locator(".ui-card").last().locator("input[type=checkbox]").nth(i);
    await c.click(); await page.waitForTimeout(300); await krok(`souhlasy-zapnuto-${i}`);
    await bezHlasek(s);
    await c.click(); await page.waitForTimeout(300); await krok(`souhlasy-vypnuto-${i}`);
    await bezHlasek(s);
  }
  r.vypadek.add("update_service_settings");
  await obsah(s).locator(".ui-card").last().locator("input[type=checkbox]").first().click();
  await krok("souhlasy-neulozeno");

  await otevri(s, "orders_kontrola");
  await krok("kontrola");
  await page.locator("[data-tour=settings-kontrola-prvni]").click();
  await krok("kontrola-otevrena");
  await page.locator("[data-tour=settings-kontrola-nova]").click();
  await krok("kontrola-neulozeno");
  r.vypadek.clear(); await bezHlasek(s);
  await page.locator("[data-tour=settings-kontrola-prvni] + button").click();
  await krok("kontrola-smazat");
  await page.keyboard.press("Escape");
  await page.locator("[data-tour=settings-kontrola-obnovit]").click();
  await krok("kontrola-obnovit");
  await page.locator("[role=dialog] button, [role=alertdialog] button").last().click();
  await krok("kontrola-vychozi");

  for (const [klic, nazev] of [["orders_handoff_options", "predani"], ["orders_device_options", "stavy-zarizeni"]] as const) {
    await otevri(s, klic);
    await cely(s, nazev);
    r.vypadek.add("update_service_settings");
    await obsah(s).locator(".ui-card .ui-dotyk").first().click();
    await krok(`${nazev}-neulozeno`);
    r.vypadek.clear();
  }

  await otevri(s, "orders_typy_zarizeni");
  await krok("typy");
  const typy = obsah(s).locator(".ui-card button[aria-expanded]");
  await typy.first().click();
  await cely(s, "typy-kolo");
  for (const i of [2, 5]) { await obsah(s).locator("[aria-label][disabled], .ui-card label[title]").nth(i).scrollIntoViewIfNeeded(); await krok(`typy-kolo-${i}`); }
  await obsah(s).locator(".ui-card .ui-button, .ui-card button").last().click();
  await cely(s, "typy-archiv");
  await typy.nth(2).click();
  await krok("typy-prazdne");
  r.vypadek.add("update_service_settings");
  await obsah(s).locator(".ui-card button").filter({ hasText: /^\+/ }).last().click();
  await krok("typy-nove-pole");
  await obsah(s).locator(".ui-card button").filter({ hasText: /^\+/ }).first().click();
  await krok("typy-novy-typ");
  r.vypadek.clear();
  await page.evaluate(() => document.getElementById("test-dotaz")?.remove());

  await otevri(s, "orders_nahradni");
  await cely(s, "nahradni");
  for (const i of [0, 1, 2]) {
    await page.locator("[data-testid=nahradni-zarizeni]").nth(i).click();
    await page.waitForTimeout(300);
    await krok(`nahradni-detail-${i}`);
    await page.locator("[data-testid=nahradni-historie-zarizeni]").scrollIntoViewIfNeeded();
    await page.locator("[data-testid=nahradni-detail] button").last().scrollIntoViewIfNeeded();
    await krok(`nahradni-detail-${i}-dole`);
    await page.keyboard.press("Escape");
  }
  r.vypadek.add("tickets"); r.vypadek.add("update_service_settings");
  await page.locator("[data-testid=nahradni-zarizeni]").first().click();
  await page.waitForTimeout(300);
  await krok("nahradni-detail-chyba");
  await page.keyboard.press("Escape");
  await obsah(s).locator(".ui-card input[type=checkbox]").last().click();
  await krok("nahradni-neulozeno");
  await bezHlasek(s);
  await page.locator("[data-tour=settings-nahradni-nove] input").first().fill("Nokia");
  await page.locator("[data-tour=settings-nahradni-pridat]").click();
  await krok("nahradni-seznam-neulozen");
  r.vypadek.clear();

  await otevri(s, "orders_navrh_terminu");
  await krok("navrh-terminu");
  await otevri(s, "orders_dni_ve_stavu");
  await cely(s, "dni-ve-stavu");
  await obsah(s).locator(".ui-card input[type=checkbox]:checked").first().click();
  await krok("dni-ve-stavu-ulozeno");
  await obsah(s).locator(".ui-card input[type=checkbox]:checked").first().click();
  await krok("dni-ve-stavu-vypnuto");
  await otevri(s, "orders_detail");
  await cely(s, "detail");
  r.vypadek.add("update_service_settings");
  await obsah(s).locator(".ui-card input[type=checkbox]").first().click();
  await krok("detail-neulozeno");

  await otevri(s, "orders_slevy");
  await krok("slevy");
  await page.locator("[data-tour=settings-slevy-nova] select").selectOption("amount");
  await page.locator("[data-tour=settings-slevy-nova] input").first().fill("50");
  await page.locator("[data-tour=settings-slevy-pridat]").click();
  await krok("slevy-neulozeno");
  r.vypadek.clear();
  for (let i = 0; i < 5; i++) { await page.locator("[data-tour=settings-slevy-nova] input").first().fill("60"); await page.locator("[data-tour=settings-slevy-pridat]").click(); }
  await krok("slevy-plno");

  await otevri(s, "orders_zasilky");
  await cely(s, "zasilky");
  await obsah(s).locator("[data-stav=done] input").click();
  await krok("zasilky-bez-stavu");
  r.vypadek.add("update_service_settings");
  await obsah(s).locator(".ui-card input[type=checkbox]").first().click();
  await krok("zasilky-neulozeno");
  r.vypadek.clear();

  await otevri(s, "orders_pripominky");
  await cely(s, "pripominky");
  const radky = obsah(s).locator(".ui-card button.ui-button, .ui-card .ui-btn, .ui-card button");
  await obsah(s).locator("input[type=date]").count();
  await radky.filter({ hasNotText: /America|Europe/ }).nth(1).click();
  await krok("pripominky-datum");
  const noveDatum = obsah(s).locator("input[type=date]");
  if (await noveDatum.count()) {
    for (const [nazev, d] of [["minule", "2026-01-01"], ["daleko", "2039-01-01"]] as const) { await noveDatum.fill(d); await noveDatum.locator("xpath=following-sibling::button[1]").click(); await krok(`pripominky-${nazev}`); await bezHlasek(s); }
  }
  await obsah(s).locator(".ui-card input[type=checkbox]").first().click();
  await page.waitForTimeout(300);
  await krok("pripominky-vypnute");
  await bezHlasek(s);
  await obsah(s).locator(".ui-card input[type=checkbox]").first().click();
  await page.waitForTimeout(300);
  await krok("pripominky-zapnute");

  await otevri(s, "orders_obory");
  await krok("obory");
  const obory = obsah(s).locator("[role=checkbox]");
  await obory.nth(1).click(); await obory.nth(2).click();
  await cely(s, "obory-nahled");
  const pridat = obsah(s).locator(".ui-card button:not([role=checkbox])").first();
  r.konflikt = true;
  await pridat.click(); await page.waitForTimeout(300);
  await krok("obory-konflikt");
  r.konflikt = false; await bezHlasek(s); r.vypadek.add("obor_pridat");
  await pridat.click(); await page.waitForTimeout(300);
  await krok("obory-chyba");
  r.vypadek.clear(); await bezHlasek(s);
  await pridat.click(); await page.waitForTimeout(300);
  await krok("obory-pridano");
});

const SEKCE = ["rezervace", "required_fields", "kontrola", "handoff_options", "device_options", "typy_zarizeni", "nahradni", "navrh_terminu", "dni_ve_stavu", "detail", "slevy", "zasilky", "pripominky", "obory"];

/** Nový servis: všechno prázdné nebo vypnuté, jedna pobočka. */
prohlidka("nastaveni-zakazky-prazdne", {
  data: () => {
    const data = priprav({ onboarding_hidden: true, zasilky: false }, 1);
    data.pripominky_servisu = [];
    return data;
  }, server, prevedeno: PREVEDENO, vlastni, nejmene: 14,
}, async (s) => {
  for (const k of SEKCE) { await otevri(s, `orders_${k}`); await s.krok(k); }
});

/** Nastavení se nenačetlo: sekce místo výchozích hodnot řekne, co se stalo. */
prohlidka("nastaveni-zakazky-vypadek", { data: () => priprav(plne()), server, prevedeno: PREVEDENO, vlastni, nejmene: 14 }, async (s) => {
  const r = rizeni.get(s.page)!;
  r.vypadek.add("service_settings"); r.vypadek.add("nastaveni_otisk");
  for (const k of SEKCE) { await otevri(s, `orders_${k}`); await s.krok(k); }
});
