import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { prohlidka, zakladniData, TECHNIK2, type Scena } from "./mock/preklad";

/** Překlad stránky Statistiky (docs/PREKLAD.md). Čísla posílá podvržená databázová funkce, záložní výpočet má vlastní průchod. */
const BRNO = "bbbbbbbb-0000-4000-8000-000000000002";
const SERVIS2 = "aaaaaaaa-0000-4000-8000-000000000002";
type Radek = Record<string, unknown>;

const marze = (name: string, count: number, revenue: number, cost: number, dalsi: Radek = {}): Radek => ({ key: name.toLowerCase(), name, count, revenue, cost, margin: revenue - cost, marginPct: revenue ? ((revenue - cost) / revenue) * 100 : 0, noCostData: cost === 0, ...dalsi });
const kpi = (k: number, z: Radek = {}): Radek => ({ totalTickets: 1240 * k, issuedTickets: 32 * k, totalRevenue: 148_250 * k, totalCosts: 61_300 * k, totalDiscounts: 2_400 * k, profit: 86_950 * k, marginPct: 58.6 * k, entriesWithoutCost: 3, entriesMissingPurchasePrice: 2, averageTicketPrice: 4_633 * k, averageTicketDurationDays: 3.24 * k, ...z });

const OPRAVY = [marze("Výměna displeje", 24, 72_000, 31_000), marze("Výměna baterie", 14, 21_000, 12_600), marze("Čištění", 9, 5_400, 0), marze("Konektor", 4, 6_400, 4_100), marze("Zadní kryt", 3, 4_500, 1_200), marze("Kamera", 2, 3_800, 2_600), marze("Diagnostika", 1, 300, 450), marze("Mikrofon", 1, 900, 300)];
const OPRAVY_PRED = [marze("Výměna displeje", 12, 36_000, 14_000), marze("Výměna baterie", 13, 19_500, 7_000), marze("Čištění", 9, 5_400, 0), marze("Reproduktor", 6, 7_200, 2_000)];
const ZARIZENI = [marze("iPhone 13", 11, 38_000, 15_000), marze("Galaxy S23", 7, 21_000, 0), marze("Pixel 8", 2, 5_000, 4_000)];
const pobocky = (k: number): Radek[] => [marze("", 20, 90_000 * k, 40_000, { key: POBOCKA, name: undefined }), marze("", 12, 58_250, 21_300, { key: BRNO, name: undefined }), marze("", 1, 0, 0, { key: "", name: undefined })];
const servisy = (k: number): Radek[] => [marze("", 20, 90_000 * k, 40_000, { key: SERVIS, name: undefined }), marze("", 12, 58_250, 21_300, { key: SERVIS2, name: undefined })];
const mesice = Array.from({ length: 24 }, (_, i) => ({ year: 2025 + Math.floor(i / 12), monthIndex: i % 12, count: i === 5 ? 0 : 20 + i, revenue: i < 3 ? 0 : 60_000 + i * 4_321, margin: i === 7 ? -8_000 : i < 3 ? 0 : 30_000 + i * 1_500 }));

const prehled = (k: number, z: Radek = {}): Radek => ({
  kpi: kpi(k), kpiPredchozi: kpi(0.8), pocetVObdobi: 1240, pocetVeVyberu: 1240, pocetPredchozi: 992, vydanoVObdobi: 32, vydanoVeVyberu: 32, vydanoPredchozi: 25,
  rozpracovano: { pocet: 9, nacenenych: 5, prijem: 14_500, naklad: 3_000 }, stavy: [], topOpravy: [], topZarizeni: [],
  marzeOpravy: k < 1 ? OPRAVY_PRED : OPRAVY, marzeZarizeni: k < 1 ? ZARIZENI.slice(0, 1) : ZARIZENI, marzePobocky: pobocky(k < 1 ? 0.6 : 1), marzeServisy: servisy(k < 1 ? 0.6 : 1), mesice, mesicOd: null, mesicDo: null, ...z,
});
const NIC = prehled(0, { kpi: { }, kpiPredchozi: {}, pocetVObdobi: 0, pocetVeVyberu: 0, vydanoVObdobi: 0, vydanoVeVyberu: 0, rozpracovano: {}, marzeOpravy: [], marzeZarizeni: [], marzePobocky: [], marzeServisy: [], mesice: [] });

const dil = (name: string, kusu: number, z: Radek = {}): Radek => ({ productId: name, name, kusu, zakazek: kusu, naklad: kusu * 900, bezCeny: 0, prodej: kusu * 1_600, nakladProMarzi: kusu * 900, ...z });
const doba = (name: string, pocet: number, median: number): Radek => ({ name, pocet, prumer: median * 1.7, median });
const PODROBNOSTI: Radek = {
  dily: [dil("Displej A", 12), dil("Baterie B", 9, { bezCeny: 2 }), dil("Konektor C", 1, { naklad: 0, bezCeny: 1, prodej: 0 }), ...["D", "E", "F", "G", "H", "I"].map((x, i) => dil(`Díl ${x}`, 7 - i))],
  dilySouhrn: { kusu: 1049, druhu: 9, naklad: 41_000, bezCeny: 3, prodej: 70_000, nakladProMarzi: 39_000 },
  doba: { pocet: 32, prumer: 4.6, median: 2 },
  dobaOpravy: [doba("Výměna displeje", 24, 0.3), doba("Výměna baterie", 14, 1), doba("Čištění", 9, 2.5), doba("Konektor", 4, 6), doba("Zadní kryt", 3, 3), doba("Kamera", 2, 2), doba("Mikrofon", 1, 5)],
  dobaZarizeni: [doba("iPhone 13", 11, 2)],
  hodiny: [["prijem", "Osobně", 0, 9, 14], ["prijem", "Osobně", 0, 10, 9], ["prijem", "Poštou", 1, 14, 5], ["prijem", null, 4, 16, 3], ["prijem", "Vlastní kurýr", 5, 7, 1], ["prijem", "Kurýr Alfa", 2, 12, 1], ["vydej", "Osobně", 1, 15, 8], ["vydej", "Osobně", 3, 16, 6], ["vydej", null, 6, 20, 1]]
    .map(([udalost, zpusob, den, hodina, pocet]) => ({ udalost, zpusob, den, hodina, pocet })),
};
const clen = (klic: string, name: string, k: number, z: Radek = {}): Radek => ({
  klic, userId: klic, name, prijato: 1200 * k, dokonceno: 18 * k, opraveno: 16 * k, odpracovanoHodin: 41.5 * k, hodiny: 3, trzbaHodin: 1_500, trzba: 74_000 * k, naklad: 30_000 * k, zisk: 44_000 * k, dobaPrumer: 4.2, dobaMedian: 0.4 + k, reklamace: k > 1 ? 2 : 0,
  predchozi: { prijato: 10, dokonceno: 12, opraveno: 14, trzba: 60_000, naklad: 20_000, zisk: 40_000, dobaMedian: 2, reklamace: 1 }, ...z,
});
const CLENOVE = [clen(UZIVATEL, "Karel Horák", 2), clen(TECHNIK2, "Eva Malá", 1, { dobaPrumer: null, dobaMedian: null, odpracovanoHodin: 0 }), clen("bez", "Bez technika (portál, automat)", 0, { predchozi: null, dobaPrumer: null, dobaMedian: null })];

function priprav(): Tabulky {
  const data = zakladniData();
  data.branches.push({ id: BRNO, service_id: SERVIS, name: "Brno", is_default: false, active: true, address_city: "Brno", created_at: "2025-02-01T00:00:00Z" });
  Object.assign(data.services[0], { vat_payer: true, prices_include_vat: true, default_vat_rate: 21 });
  data.service_memberships.forEach((m) => { m.skryty = false; });
  data.tickets.forEach((t, i) => {
    t.ukazka = false;
    // Kdy stav nastal: část zakázek leží přes týden, jedna je z dneška.
    t.status_changed_at = new Date(Date.UTC(2026, 11, 9 - (i * 3) % 25, 8)).toISOString();
    t.handoff_method = i % 3 ? "Osobně" : null;
    t.handback_method = i % 4 ? "Osobně" : "Poštou";
    if (i % 5 === 0) t.performed_repairs[0].costs = 400 + i * 40;
  });
  return data;
}
function pripravServisy(): Tabulky {
  const data = priprav();
  data.services.push({ ...data.services[0], id: SERVIS2, name: "Druhý servis" });
  Object.assign(data.services[0], { vat_payer: false });
  data.service_memberships.push({ ...data.service_memberships[0], service_id: SERVIS2, services: { active: true, name: "Druhý servis" } });
  data.service_entitlements.push({ service_id: SERVIS, module: "consolidated", active: true, valid_until: null, quota: null });
  return data;
}

type Rizeni = { vypadek: Set<string>; prehled: (k: number) => Radek; podrobnosti: Radek; clenove: Radek[] };
const rizeni = new WeakMap<Page, Rizeni>();

async function server(page: Page, data: Tabulky): Promise<void> {
  const r: Rizeni = { vypadek: new Set(), prehled: (k) => prehled(k), podrobnosti: PODROBNOSTI, clenove: CLENOVE };
  rizeni.set(page, r);
  const hlavicky = { "access-control-allow-origin": "*" };
  await page.route(/\/rest\/v1\/(rpc\/statistiky_\w+|tickets)(\?|$)/, (route) => {
    const req = route.request(), co = new URL(req.url()).pathname.split("/").pop()!;
    // Zakázky si čtou i jiné části aplikace, výpadek se týká jen dotazu Statistik.
    if (req.method() === "OPTIONS" || (co === "tickets" && !req.url().includes("service_id=in."))) return route.fallback();
    if (r.vypadek.has(co)) return route.fulfill({ status: 500, headers: hlavicky, contentType: "application/json", body: JSON.stringify({ message: "canceling statement due to statement timeout" }) });
    if (co === "tickets") return route.fallback();
    const telo = req.postDataJSON() as { p_do: string | null };
    if (co === "statistiky_prehled") return route.fulfill({ headers: hlavicky, json: r.prehled(telo.p_do && telo.p_do < "2026-12-09" ? 0.8 : 1) });
    return route.fulfill({ headers: hlavicky, json: co === "statistiky_podrobnosti" ? r.podrobnosti : co === "statistiky_clenove" ? r.clenove : [{ userId: UZIVATEL, name: "Karel Horák", prijato: 4, dokonceno: 3, odpracovanoHodin: 2, bezicichUseku: 0, hodiny: 1, trzbaHodin: 500 }] });
  });
  void data;
}

const vlastni = ["Displej A", "Baterie B", "Konektor C", ...["D", "E", "F", "G", "H", "I"].map((x) => `Díl ${x}`), "iPhone 13", "Galaxy S23", "Pixel 8", "Vlastní kurýr", "Kurýr Alfa", "Druhý servis", ...[...OPRAVY, ...OPRAVY_PRED].map((o) => String(o.name)), "Výměna displeje", "canceling statement due to statement timeout"];
const PREVEDENO = "[data-tour=statistics-main], [data-hlasky]";
const spolecne = { server, prevedeno: PREVEDENO, vlastni };
const cekej = async (s: Scena) => { await s.page.waitForTimeout(150); await s.page.waitForFunction(() => !document.querySelector(".stats-skeleton"), undefined, { timeout: 8_000 }); };
const obdobi = async (s: Scena, i: number) => { await s.page.locator("[data-tour=statistics-period] button").nth(i).click(); await cekej(s); };
const karta = (s: Scena, tour: string) => s.page.locator(`[data-tour=statistics-${tour}]`);
/** Zapíše obrazovku s danou kartou ve výřezu. */
const uKarty = async (s: Scena, tour: string, nazev: string) => { await karta(s, tour).scrollIntoViewIfNeeded(); await s.krok(nazev); };
const rozbal = (s: Scena, otevrit = true) => s.page.evaluate((o) => document.querySelectorAll<HTMLDetailsElement>("[data-tour=statistics-main] details").forEach((d) => { d.open = o; }), otevrit);
/** Export: soubory jsou pro účetní a cizí nástroje, v každém jazyce stejné. */
const stahni = async (s: Scena, i: number, nazev: string) => {
  await karta(s, "export-ai").locator("button").first().click();
  if (i === 0) await s.krok("export-nabidka");
  const [soubor] = await Promise.all([s.page.waitForEvent("download"), s.page.locator("[role=menuitem]").nth(i).click()]);
  const slozka = process.env.PREKLAD_OTISK;
  if (slozka) { mkdirSync(`${slozka}/exporty`, { recursive: true }); await soubor.saveAs(`${slozka}/exporty/${nazev}-${await s.page.locator("html").getAttribute("lang")}-${s.vzhled}-${s.zarizeni}`); }
  await soubor.path();
};

prohlidka("statistiky", { ...spolecne, data: priprav, nejmene: 40 }, async (s) => {
  const { page, krok, prejdi, zarizeni } = s;
  const r = rizeni.get(page)!;
  await prejdi("statistics");
  await cekej(s);
  await krok("prehled");
  await rozbal(s);
  for (const k of ["zmeny", "stavy", "trend", "pobocky", "ztraty", "zebricek", "dily", "doba", "hodiny"]) await uKarty(s, k, `karta-${k}`);
  await rozbal(s, false);

  // Žebříček: řazení, všechny řádky, zařízení, zúžení na opravu.
  const zebricek = karta(s, "zebricek");
  await zebricek.locator("select").selectOption("pct");
  await zebricek.locator(".st-vic button").click();
  await uKarty(s, "zebricek", "zebricek-vse");
  await zebricek.locator(".ui-segmented button").nth(1).click();
  await uKarty(s, "zebricek", "zebricek-zarizeni");
  await zebricek.locator("tbody tr, .st-radek").first().click();
  await cekej(s);
  await page.locator(".st-filtr").scrollIntoViewIfNeeded();
  await krok("zuzeno-zarizeni");
  await page.locator(".st-filtr button").click();
  await cekej(s);
  await karta(s, "zmeny").locator(".st-postreh button").first().click();
  await cekej(s);
  await page.locator(".st-filtr").scrollIntoViewIfNeeded();
  await krok("zuzeno-oprava");
  await page.locator(".st-filtr button").click();
  await cekej(s);

  // Díly, doba, hodiny.
  await karta(s, "dily").locator(".st-paticka button").first().click();
  await uKarty(s, "dily", "dily-vse");
  await karta(s, "doba").locator(".st-paticka button").first().click();
  await uKarty(s, "doba", "doba-vse");
  await karta(s, "doba").locator(".ui-segmented button").nth(1).click();
  await uKarty(s, "doba", "doba-zarizeni");
  const hodiny = karta(s, "hodiny");
  await hodiny.locator("[role=img] [tabindex]").first().click();
  await uKarty(s, "hodiny", "hodiny-bunka-prazdna");
  await hodiny.locator("[role=img] [tabindex]").nth(zarizeni === "telefon" ? 1 : 2).click();
  await hodiny.locator("button[aria-expanded]").click();
  await uKarty(s, "hodiny", "hodiny-tabulka");
  await hodiny.locator("select").selectOption({ index: 1 });
  await uKarty(s, "hodiny", "hodiny-osobne");
  await hodiny.locator(".ui-segmented").first().locator("button").nth(1).click();
  await uKarty(s, "hodiny", "hodiny-vydej");
  await hodiny.locator(".ui-segmented").nth(1).locator("button").nth(2).click();
  await uKarty(s, "hodiny", "hodiny-vydej-neuvedeno");

  // Měsíc z grafu.
  await karta(s, "trend").locator(".st-graf__sloupec").nth(8).click();
  await cekej(s);
  await uKarty(s, "trend", "mesic-z-grafu");
  await karta(s, "trend").locator(".st-graf__sloupec").nth(8).click();
  await cekej(s);

  // Období, šipky, porovnání, DPH.
  for (const [i, n] of [[0, "dnes"], [1, "tyden"], [3, "kvartal"], [4, "rok"], [5, "vse"], [6, "vlastni"]] as const) {
    await obdobi(s, i);
    await page.locator(".st-lista").scrollIntoViewIfNeeded();
    await krok(`obdobi-${n}`);
    if (i > 4) continue;
    await page.locator(".st-sipka").first().click();
    await cekej(s);
    await krok(`obdobi-${n}-minule`);
    if (i !== 0) continue;
    await page.locator(".st-sipka").first().click();
    await cekej(s);
    await krok("obdobi-predevcirem");
  }
  await page.locator(".st-vlastni input").first().fill("2026-11-03");
  await page.locator(".st-vlastni input").last().fill("2026-12-02");
  await cekej(s);
  await krok("obdobi-vlastni-datumy");
  await obdobi(s, 2);
  await karta(s, "porovnat").selectOption("loni");
  await cekej(s);
  await krok("porovnat-loni");
  await karta(s, "porovnat").selectOption("vypnuto");
  await cekej(s);
  await krok("porovnat-vypnuto");
  await karta(s, "dph").selectOption("s");
  await rozbal(s);
  await page.waitForTimeout(300);
  await krok("s-dph");
  await uKarty(s, "zmeny", "s-dph-zmeny");
  await uKarty(s, "dily", "s-dph-dily");
  await karta(s, "porovnat").selectOption("predchozi");
  await cekej(s);

  // Členové.
  await karta(s, "view-clenove").click();
  await karta(s, "clenove").and(page.locator("[data-nacteno=ano]")).waitFor();
  await rozbal(s);
  await krok("clenove");
  await karta(s, "clenove").locator(".st-poznamka").scrollIntoViewIfNeeded();
  await krok("clenove-dole");
  await karta(s, "dph").selectOption("bez");
  await karta(s, "clenove").locator(".ui-segmented button").nth(2).click();
  await krok("clenove-nejrychlejsi");
  r.clenove = [];
  await obdobi(s, 1);
  await page.waitForTimeout(300);
  await krok("clenove-nikdo");
  r.vypadek.add("statistiky_clenove");
  await obdobi(s, 4);
  await page.waitForTimeout(300);
  await krok("clenove-chyba");

  // Zakázky v období.
  await karta(s, "view-tabulka").click();
  await cekej(s);
  await karta(s, "export").waitFor();
  await krok("zakazky");
  await karta(s, "dph").selectOption("s");
  await krok("zakazky-s-dph");
  await stahni(s, 0, "zakazky.csv");
  await stahni(s, 1, "prehled.md");
  await krok("export-hotovy");
  await stahni(s, 2, "prehled.json");
  await obdobi(s, 6);
  await page.locator(".st-vlastni input").first().fill("2025-01-03");
  await page.locator(".st-vlastni input").last().fill("2025-01-04");
  await cekej(s);
  await krok("zakazky-zadne");
});

prohlidka("statistiky-prazdne", { ...spolecne, data: priprav, nejmene: 8 }, async (s) => {
  const { page, krok, prejdi } = s;
  const r = rizeni.get(page)!;
  r.prehled = () => NIC;
  r.podrobnosti = {};
  await page.route(/\/rest\/v1\/tickets\?.*status_changed_at/, (route) => route.fulfill({ headers: { "access-control-allow-origin": "*", "content-range": "*/0" }, json: [] }));
  await prejdi("statistics");
  await cekej(s);
  await rozbal(s);
  await krok("nic");
  for (const k of ["zmeny", "stavy", "trend", "pobocky", "zebricek", "dily", "hodiny"]) await uKarty(s, k, `nic-${k}`);
  await karta(s, "zebricek").locator(".ui-segmented button").nth(1).click();
  await karta(s, "hodiny").locator(".ui-segmented button").nth(1).click();
  await uKarty(s, "zebricek", "nic-zarizeni");
  await karta(s, "porovnat").selectOption("vypnuto");
  await cekej(s);
  await uKarty(s, "zmeny", "nic-bez-porovnani");
  // Jen něco málo: jedna oprava bez nákladů, díly s cenou, bez poboček.
  r.prehled = (k) => prehled(k, { kpi: kpi(k, { entriesWithoutCost: 1, entriesMissingPurchasePrice: 1, totalDiscounts: 0, issuedTickets: 1 }), rozpracovano: { pocet: 1 }, marzeOpravy: [marze("Čištění", 1, 600, 0)] });
  r.podrobnosti = { ...PODROBNOSTI, dily: [dil("Displej A", 1, { prodej: 0 })], dilySouhrn: { kusu: 1, druhu: 1, naklad: 900, bezCeny: 0, prodej: 0, nakladProMarzi: 0 } };
  await obdobi(s, 1);
  await rozbal(s);
  await krok("malo");
  for (const k of ["zmeny", "ztraty", "zebricek", "dily"]) await uKarty(s, k, `malo-${k}`);
});

prohlidka("statistiky-vypadek", { ...spolecne, data: priprav, nejmene: 4 }, async (s) => {
  const { page, krok, prejdi } = s;
  const r = rizeni.get(page)!;
  // Databázová funkce neodpovídá: čísla se počítají v prohlížeči.
  for (const f of ["statistiky_prehled", "statistiky_podrobnosti", "statistiky_technici"]) r.vypadek.add(f);
  await prejdi("statistics");
  await cekej(s);
  await rozbal(s);
  await krok("zaloha");
  for (const k of ["pobocky", "zebricek", "hodiny"]) await uKarty(s, k, `zaloha-${k}`);
  await stahni(s, 1, "zaloha.md");
});

prohlidka("statistiky-nenacteno", { ...spolecne, data: priprav, nejmene: 2 }, async (s) => {
  const { page, krok, prejdi } = s;
  const r = rizeni.get(page)!;
  for (const f of ["statistiky_prehled", "statistiky_podrobnosti", "tickets"]) r.vypadek.add(f);
  await prejdi("statistics");
  await page.locator("[data-tour=statistics-main] [role=alert]").waitFor();
  await krok("nenacteno");
  // Čísla už zase chodí, jednotlivé zakázky ne.
  r.vypadek.delete("statistiky_prehled");
  await page.locator("[data-tour=statistics-main] [role=alert] button").click();
  await cekej(s);
  await krok("bez-podrobnosti");
});

prohlidka("statistiky-servisy", { ...spolecne, data: pripravServisy, nejmene: 3 }, async (s) => {
  const { page, krok, prejdi } = s;
  await prejdi("statistics");
  await cekej(s);
  await krok("jeden-servis");
  await page.locator(".st-lista .ui-segmented").nth(1).locator("button").nth(1).click();
  await cekej(s);
  await krok("vsechny-servisy");
  await rozbal(s);
  await uKarty(s, "pobocky", "servisy-vedle-sebe");
});
