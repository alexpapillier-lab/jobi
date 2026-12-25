import type { Page } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { den, prohlidka, zakladniData, TECHNIK2, type Scena } from "./mock/preklad";
import { predaniText } from "../supabase/functions/_shared/dpd";
import { predaniTextPpl } from "../supabase/functions/_shared/ppl";

/** Překlad stránky Zásilky a přepravy DPD a PPL (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const OSTRAVA = "bbbbbbbb-0000-4000-8000-000000000003";
const kdy = "2025-01-01T00:00:00Z";
type Radek = Record<string, unknown>;

const zasilka = (cislo: number, status: string, od: string, kam: string, zakazky: Radek[], dalsi: Radek = {}, prevzato: number[] = []): Radek => ({
  id: `zas${cislo}`, service_id: SERVIS, cislo, from_branch_id: od, to_branch_id: kam, status, carrier: "", tracking_number: "", note: "", created_by: UZIVATEL, created_at: den(-cislo, 9),
  sent_at: status === "draft" ? null : den(-cislo, 12), sent_by: status === "draft" ? null : UZIVATEL,
  ticket_shipment_items: zakazky.map((t, i) => ({
    id: `p${cislo}-${i}`, shipment_id: `zas${cislo}`, ticket_id: t.id, added_at: den(-cislo, 10), added_by: UZIVATEL, note: "",
    received_at: prevzato.includes(i) ? den(-1, 8) : null, received_by: prevzato.includes(i) ? TECHNIK2 : null,
  })), ...dalsi,
});

/** Zásilky ve všech stavech; koncept 1 má zakázky na cestu domů i cizí. */
function priprav(): Tabulky {
  const data = zakladniData();
  const t = data.tickets;
  data.branches.push(...[[BRNO, "Brno"], [OSTRAVA, "Ostrava"]].map(([id, name]) => ({ id, service_id: SERVIS, name, is_default: false, active: true, address_city: name, created_at: "2025-02-01T00:00:00Z" })));
  t.slice(0, 3).forEach((z) => { z.branch_id = BRNO; z.location_branch_id = POBOCKA; });
  Object.assign(t[3], { branch_id: OSTRAVA, location_branch_id: POBOCKA });
  t.slice(4, 6).forEach((z) => { z.branch_id = POBOCKA; });
  Object.assign(t[6], { transit_shipment_id: "zas3" });
  Object.assign(t[12], { location_branch_id: BRNO });
  const cizi = { id: "99999999-0000-4000-8000-000000000009" };
  data.ticket_shipments = [
    zasilka(1, "draft", POBOCKA, BRNO, [t[0], t[4]], { note: "2 krabice" }),
    zasilka(2, "draft", POBOCKA, OSTRAVA, []),
    zasilka(3, "sent", POBOCKA, BRNO, [t[6], t[7], t[8]], { carrier: "PPL", tracking_number: "TR 1" }),
    zasilka(4, "sent", BRNO, POBOCKA, [t[9], t[10], cizi, t[12]], { carrier: "Kurýr Alfa", tracking_number: "77" }, [0]),
    zasilka(5, "sent", BRNO, OSTRAVA, [t[13]]),
    zasilka(6, "sent", OSTRAVA, POBOCKA, [], { note: "nářadí" }),
    zasilka(7, "received", POBOCKA, BRNO, [t[14], t[15]], { received_at: den(-1, 8), received_by: TECHNIK2, carrier: "DPD" }, [0, 1]),
    zasilka(8, "cancelled", POBOCKA, BRNO, [t[16]], { cancelled_at: den(-2, 8), cancelled_by: "99999999-9999-4999-8999-999999999999" }),
    zasilka(9, "received", BRNO, POBOCKA, [], { sent_by: null, received_at: den(-3, 8), received_by: TECHNIK2, note: "díly" }),
  ];
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, zasilky: true } }];
  return data;
}

const dpd = (z: Radek = {}): Radek => ({ id: "d1", service_id: SERVIS, shipment_id: "zas1", mode: "label", varianta: "standard_shop", parcels: 1, testovaci: true, parcel_numbers: ["0530"], pickup_order_id: null, pickup_date: null, status: "created", status_text: predaniText("standard_shop", "label"), delivered_at: null, tracking_at: null, created_at: den(0, 8), created_by: UZIVATEL, cancelled_at: null, cancelled_by: null, ...z });
const ppl = (z: Radek = {}): Radek => ({ id: "x1", service_id: SERVIS, shipment_id: "zas1", parcels: 1, produkt: "PRIV", reference: "Z-1", shipment_numbers: ["777"], status: "created", status_text: predaniTextPpl(true), last_error: null, delivered_at: null, tracking_at: null, created_at: den(0, 8), created_by: UZIVATEL, cancelled_at: null, cancelled_by: null, ...z });

function pripravDopravu(): Tabulky {
  const data = priprav();
  data.preprava_dpd = [{ service_id: SERVIS, zapnuto: true, dsw: "1", testovaci: true, ma_klic: true, updated_at: kdy }];
  data.preprava_ppl = [{ service_id: SERVIS, zapnuto: true, client_id: "1", produkt: "PRIV", ma_klic: true, updated_at: kdy }];
  data.branches[0].ppl_svoz = true;
  data.ticket_shipment_dpd = [
    dpd({ id: "d3", shipment_id: "zas3", mode: "courier", varianta: "collection", parcels: 3, status: "pickup_ordered", pickup_order_id: "55", pickup_date: "2026-12-10", status_text: predaniText("collection", "courier") }),
    dpd({ id: "d7", shipment_id: "zas7", status: "delivered", parcels: 5, delivered_at: den(-1, 7) }),
  ];
  data.ticket_shipment_ppl = [ppl({ id: "x4", shipment_id: "zas4", status: "in_transit", parcels: 2, status_text: null, tracking_at: den(0, 7) }), ppl({ id: "x5", shipment_id: "zas5", status: "pending", status_text: null, shipment_numbers: [] }),
    ppl({ id: "x8", shipment_id: "zas8", status: "cancelled", cancelled_at: den(-2, 7), cancelled_by: UZIVATEL })];
  return data;
}

type Rizeni = { vypadek: Set<string>; funkce: Record<string, { status?: number; telo: Radek }> };
const rizeni = new WeakMap<Page, Rizeni>();

async function server(page: Page, data: Tabulky): Promise<void> {
  const r: Rizeni = { vypadek: new Set(), funkce: {} };
  rizeni.set(page, r);
  const hlavicky = { "access-control-allow-origin": "*" };
  const chyba = { status: 500, headers: hlavicky, contentType: "application/json", body: JSON.stringify({ message: "canceling statement due to statement timeout" }) };
  await page.addInitScript(() => { window.open = () => window; });
  await page.route(/\/rest\/v1\/(ticket_shipments|ticket_shipment_items|tickets|rpc\/zasilka_\w+)(\?|$)/, (route) => {
    const req = route.request(), u = new URL(req.url()), co = u.pathname.split("/").pop()!;
    if (req.method() === "OPTIONS") return route.fallback();
    if (r.vypadek.has(`${req.method()} ${co}`)) return route.fulfill(chyba);
    // Položky jsou vnořené, falešný server vnořené vztahy nevrací.
    if (co === "ticket_shipments" && req.method() === "GET" && u.search.includes("ticket_shipment_items")) return route.fulfill({ headers: hlavicky, json: data.ticket_shipments });
    if (co === "ticket_shipments" && req.method() === "POST") {
      const nova = zasilka(10, "draft", "", "", [], { created_at: den(0, 10), ...(req.postDataJSON() as Radek) });
      data.ticket_shipments.unshift(nova);
      return route.fulfill({ status: 201, headers: hlavicky, json: nova });
    }
    return route.fallback();
  });
  await page.route(/\/functions\/v1\/zasilka-(dpd|ppl)/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback();
    const o = r.funkce[(route.request().postDataJSON() as { action: string }).action] ?? { telo: {} };
    return route.fulfill({ status: o.status ?? 200, headers: hlavicky, json: o.telo });
  });
}
/** Vybraná pobočka v liště nahoře: směry „k nám“ a „od nás“. */
const naPobocce = async (page: Page, data: Tabulky) => {
  await page.addInitScript(([s, p]) => localStorage.setItem(`jobsheet_active_branch__${s}`, p), [SERVIS, POBOCKA] as const);
  await server(page, data);
};

const vlastni = ["PPL", "DPD", "GLS", "Zásilkovna", "Česká pošta", "Kurýr Alfa", "nic takového"];
const PREVEDENO = "[data-tour=page-zasilky], .zs-dialog, [role=dialog], [data-hlasky]";
const bezHlasek = async ({ page, zkus }: Scena) => { while (await zkus("[data-hlasky] [title]")) await page.waitForTimeout(300); };
/** Otevře zásilku podle čísla (seznam i přepínač stavu mohou být jinde na obrazovce). */
const otevri = async (s: Scena, cislo: number, zalozka = 0) => {
  if (s.zarizeni === "telefon") await s.zkus(".zs-zpet");
  await s.page.locator("[data-tour=zasilky-zalozky] button").nth(zalozka).click();
  await s.page.locator(".zs-radek").filter({ hasText: `Z-${String(cislo).padStart(4, "0")}` }).click();
  await s.page.waitForTimeout(300);
};
const detail = (s: Scena) => s.page.locator("[data-tour=zasilky-detail]");
const cely = async (s: Scena, nazev: string) => {
  await s.krok(nazev);
  await s.page.locator(".zs-historie summary").scrollIntoViewIfNeeded();
  await s.krok(`${nazev}-dole`);
};

prohlidka("zasilky", { data: priprav, server: naPobocce, prevedeno: PREVEDENO, vlastni, nejmene: 35 }, async (s) => {
  const { page, zarizeni, krok, zkus, prejdi } = s;
  const r = rizeni.get(page)!;
  await prejdi("zasilky");
  await krok("seznam");
  for (const i of [0, 1, 2]) {
    if (await page.locator(".zs-ukol").nth(i).isEnabled()) { await page.locator(".zs-ukol").nth(i).click(); await krok(`ukol-${i}`); }
  }
  for (const i of [3, 4, 0]) { await page.locator("[data-tour=zasilky-zalozky] button").nth(i).click(); await krok(`zalozka-${i}`); }
  await page.locator("[data-tour=zasilky-hledat-zasilku]").fill("nic takového");
  await krok("nic-nenalezeno");
  await zkus(".zs-prazdne button");

  // Koncept: nabídka domů, sken se všemi výsledky, výběr, odeslání.
  await otevri(s, 1);
  await cely(s, "koncept");
  await page.locator(".zs-dopravce").last().click();
  await krok("jiny-dopravce");
  const sken = page.locator("[data-tour=zasilky-sken] input");
  const kody = data(page);
  for (const [nazev, kod] of [["neni", "ZK999999"], ["uz-je", kody[0]], ["cestuje", kody[6]], ["jinde", kody[12]], ["pridano", kody[5]]] as const) {
    await sken.fill(kod); await sken.press("Enter"); await page.waitForTimeout(500);
    await krok(`sken-${nazev}`);
  }
  r.vypadek.add("GET tickets");
  await sken.fill("ZK888888"); await sken.press("Enter"); await page.waitForTimeout(500);
  await krok("sken-neovereno");
  r.vypadek.clear(); r.vypadek.add("POST ticket_shipment_items");
  await sken.fill(kody[1]); await sken.press("Enter"); await page.waitForTimeout(500);
  await krok("sken-nepridano");
  r.vypadek.clear();
  await bezHlasek(s);
  await zkus(".zs-navrh button");
  await krok("pridany-domu");
  await bezHlasek(s);
  const pridat = page.locator("[data-tour=zasilky-pridat-zakazky]");
  await pridat.locator("input[type=checkbox]").first().click();
  await pridat.locator("[role=group] button, [role=radiogroup] button, .ui-segmented button").last().click();
  await krok("vyber-i-hotove");
  await page.locator("[data-tour=zasilky-hledat]").fill("nic takového");
  await krok("hledani-nic");
  await page.locator("[data-tour=zasilky-hledat]").fill("");
  await zkus("[data-tour=zasilky-odeslat]");
  await krok("odeslana");
  await bezHlasek(s);
  await detail(s).locator(".zs-detail__hlava button").last().click();
  await krok("smazat-dotaz");
  await page.locator("[role=dialog] button").last().click();
  await krok("smazano");
  await bezHlasek(s);

  // Prázdný koncept se odesílá až po potvrzení.
  await otevri(s, 2);
  await krok("prazdny-koncept");
  await zkus("[data-tour=zasilky-odeslat]");
  await krok("prazdny-dotaz");
  await page.locator("[role=dialog] button").first().click();

  // Na cestě: převzetí, storno.
  await otevri(s, 3);
  await cely(s, "na-ceste");
  await detail(s).locator(".zs-detail__hlava button").last().click();
  await krok("storno-dotaz");
  await page.locator("[role=dialog] button").last().click();
  await krok("stornovano");
  await bezHlasek(s);
  await otevri(s, 4);
  await cely(s, "chybi");
  for (const [nazev, kod] of [["prevzata", kody[9]], ["oznacena", kody[10]], ["nepatri", "ZK777777"]] as const) {
    await sken.fill(kod); await sken.press("Enter"); await page.waitForTimeout(300);
    await krok(`prevzeti-${nazev}`);
  }
  await page.locator(".zs-sekce__nadpis button").first().click();
  await krok("prevzeti-vse");
  await zkus("[data-tour=zasilky-prevzit]");
  await krok("prevzato");
  await bezHlasek(s);
  await otevri(s, 6);
  await krok("bez-zakazek");
  await zkus(".zs-pata button");
  await krok("bez-zakazek-prevzata");
  await bezHlasek(s);
  await otevri(s, 7, 3);
  await cely(s, "prevzata");
  await otevri(s, 9, 3);
  await krok("prevzata-prazdna");
  await otevri(s, 8, 4);
  await cely(s, "stornovana");

  // Nová zásilka.
  if (zarizeni === "telefon") await zkus(".zs-zpet");
  await zkus("[data-tour=zasilky-nova]");
  await page.locator("[data-tour=zasilky-cilova-pobocka]").selectOption(BRNO);
  await page.waitForTimeout(400);
  await krok("nova");
  await page.locator(".zs-dialog__pata button").nth(2).click();
  await page.waitForTimeout(700);
  await krok("zalozena");
  await bezHlasek(s);
  if (zarizeni === "telefon") await zkus(".zs-zpet");
  await zkus("[data-tour=zasilky-nova]");
  await page.locator("[data-tour=zasilky-cilova-pobocka]").selectOption("");
  await krok("nova-bez-cile");
  await page.keyboard.press("Escape");
  await prejdi("zasilky", { openShipmentId: "neni" });
  await krok("odkaz-nenalezen");
});

/** Čísla zakázek podle pořadí v datech (nejnovější první). */
const data = (_: Page) => Array.from({ length: 60 }, (_x, i) => `ZK${100060 - i}`);

prohlidka("zasilky-doprava", { data: pripravDopravu, server, prevedeno: PREVEDENO, vlastni: [...vlastni, "v depu"], nejmene: 24 }, async (s) => {
  const { page, zarizeni, krok, zkus, prejdi, data } = s;
  const r = rizeni.get(page)!;
  const obnov = async () => { if (zarizeni === "telefon") await zkus(".zs-zpet"); await page.waitForTimeout(300); };
  const D = page.locator("[data-tour=zasilky-dpd]"), P = page.locator("[data-tour=zasilky-ppl]");
  await prejdi("zasilky");
  await krok("vsechny-pobocky");
  // PPL: založení s chybou, úspěšné, štítek se připravuje, zrušení.
  await otevri(s, 1);
  await krok("ppl-formular");
  r.funkce.create = { status: 502, telo: {} };
  await P.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("ppl-chyba-serveru");
  await bezHlasek(s);
  r.funkce.create = { telo: { objednavka: ppl({ status_text: null }), labelBase64: null, varovani: null } };
  data.ticket_shipment_ppl.push(ppl());
  await P.locator("button").last().click(); await page.waitForTimeout(700);
  await krok("ppl-zalozeno");
  await bezHlasek(s);
  r.funkce.cancel = { telo: { ok: true } };
  await P.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("ppl-zruseno");
  await bezHlasek(s);
  data.ticket_shipment_ppl.pop();
  data.ticket_shipment_ppl.push(ppl({ status: "error", last_error: "PSC 1", status_text: null }));
  await D.or(P).first().waitFor();
  await prekresli(page, zkus);
  await krok("ppl-odmitnuto");

  // DPD: štítek i kurýr, výběr dne, potvrzení, rušení mimo provoz.
  await P.locator("button").filter({ hasText: "DPD" }).first().click();
  await krok("dpd-stitek");
  await D.locator("button").filter({ hasNotText: /DPD|PPL/ }).nth(1).click();
  await krok("dpd-kuryr");
  r.funkce.create = { telo: { objednavka: dpd({ mode: "courier", status_text: null }), labelBase64: null, varovani: null } };
  await D.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("dpd-kuryr-objednan");
  await bezHlasek(s);
  data.ticket_shipment_dpd.push(dpd());
  r.funkce.create = { telo: { objednavka: dpd({ status_text: null }), labelBase64: null, varovani: null } };
  await D.locator("button").filter({ hasNotText: /DPD|PPL/ }).first().click();
  await D.locator("button").last().click(); await page.waitForTimeout(700);
  await krok("dpd-objednano");
  await bezHlasek(s);
  await krok("dpd-stitek-hotovy");
  await D.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("dpd-stitek-zrusen");
  await bezHlasek(s);
  await obnov();

  await otevri(s, 3);
  await krok("dpd-svoz");
  r.funkce.cancel = { status: 409, telo: { error: "vypnuto", code: "dpd_zruseni_nedostupne", pickupOrderId: "55" } };
  await D.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("dpd-rucne-zrusit");
  r.funkce.cancel = { telo: { ok: true } };
  await page.locator("[role=dialog] button").last().click(); await page.waitForTimeout(500);
  await krok("dpd-rucne-zruseno");
  await bezHlasek(s);
  await D.locator("button").last().click(); await page.waitForTimeout(500);
  await krok("dpd-svoz-zrusen");
  await bezHlasek(s);
  await detail(s).locator(".zs-detail__hlava button").last().click();
  await krok("storno-s-dpd");
  await page.locator("[role=dialog] button").first().click();
  await otevri(s, 4);
  await cely(s, "ppl-na-ceste");
  await detail(s).locator(".zs-detail__hlava button").last().click();
  await krok("storno-s-ppl");
  await page.locator("[role=dialog] button").first().click();
  await otevri(s, 5);
  await cely(s, "ppl-zpracovava");
  await otevri(s, 7, 3);
  await cely(s, "dpd-doruceno");
  await otevri(s, 8, 4);
  await cely(s, "ppl-stornovane");
});

/** Stránka si zásilky načte znovu po každé akci; tahle nic nemění. */
async function prekresli(page: Page, zkus: Scena["zkus"]) {
  await zkus("[data-tour=zasilky-polozky] button >> nth=-1");
  await page.waitForTimeout(600);
}

const jedna = () => { const d = priprav(); d.branches.splice(1); d.ticket_shipments = []; return d; };
prohlidka("zasilky-jedna-pobocka", { data: jedna, server, prevedeno: PREVEDENO, vlastni, nejmene: 1 }, async ({ krok, prejdi }) => {
  await prejdi("zasilky");
  await krok("malo-pobocek");
});

const prazdne = () => { const d = priprav(); d.ticket_shipments = []; return d; };
prohlidka("zasilky-prazdne", { data: prazdne, server, prevedeno: PREVEDENO, vlastni, nejmene: 6 }, async ({ page, krok, prejdi }) => {
  const r = rizeni.get(page)!;
  r.vypadek.add("GET ticket_shipments");
  await prejdi("zasilky");
  await krok("nenacteno");
  r.vypadek.clear();
  await page.locator(".zs-prazdne button").first().click();
  await page.waitForTimeout(500);
  for (const i of [0, 1, 2, 3]) { await page.locator("[data-tour=zasilky-zalozky] button").nth(i).click(); await krok(`prazdne-${i}`); }
  r.vypadek.add("POST ticket_shipments");
  await page.locator("[data-tour=zasilky-nova]").click();
  await page.locator("[data-tour=zasilky-zalozit]").click();
  await page.waitForTimeout(500);
  await krok("nezalozeno");
});
