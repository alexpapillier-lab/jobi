import type { Page } from "@playwright/test";
import { POBOCKA, SERVIS, type Tabulky } from "./mock/backend";
import { den, klik, krokBezHlasek, posun, potvrd, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: Nastavení → Firmy, Pobočky, Migrace z jiného systému a Ochrana údajů (docs/PREKLAD.md). */
const BRNO = "bbbbbbbb-0000-4000-8000-0000000000b2";
const OLOMOUC = "bbbbbbbb-0000-4000-8000-0000000000b3";
const FIRMA_B = "cccccccc-0000-4000-8000-0000000000c1";
const FIRMA_C = "cccccccc-0000-4000-8000-0000000000c2";
const FIRMA_D = "cccccccc-0000-4000-8000-0000000000c3";
const DNES = den(0, 12);
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };

type Pomery = {
  /** Cesta („firmy“, „POST firmy“, „rpc/…“) → znění chyby databáze. */
  chyby: Record<string, string>;
  obrat: unknown; odhad: unknown; vychozi: unknown; nahled: Record<string, unknown>; protokol: Record<string, unknown>;
};
const pomery = new WeakMap<Page, Pomery>();

const firma = (id: string, nazev: string, kod: string, zmena: Record<string, unknown> = {}) => ({ id, service_id: SERVIS, nazev, kod, ico: "12345678", dic: "CZ12345678", platce_dph: true, archivovana: false, poradi: 0, created_at: den(-90, 9), ...zmena });
const pravidlo = (id: string, poradi: number, firma_id: string | null, zmena: Record<string, unknown> = {}) => ({ id, service_id: SERVIS, poradi, nazev: "", aktivni: true, pobocky: [], zakaznici: [], jen_b2b: false, zarizeni: [], predani: [], firma_id, created_at: den(-30, 9), ...zmena });
const beh = (id: string, dni: number, zmena: Record<string, unknown> = {}) => ({ id, spustenoAt: den(dni, 3, 15), zdroj: "cron", spustil: null, poLetech: 5, pocetZakazniku: 1, pocetZakazekBezKarty: 0, pocetZakazek: 1, pocetSmsKonverzaci: 1, pocetSouboru: 0, souboruCeka: 0, souboryHotovo: null, chybaSouboru: null, ...zmena });

function priprav(): Tabulky {
  const data = zakladniData();
  data.service_entitlements.push({ ...data.service_entitlements[0], module: "vice_ico" });
  const [hlavni] = data.branches;
  data.branches = [
    { ...hlavni, code: "", address_street: "Dlouhá 1", address_zip: "110 00", address_city: "Praha", phone: "+420 700 000 001" },
    { ...hlavni, id: BRNO, name: "Brno", is_default: false, code: "BR", ico: "87654321", bank_account: "123/0100", ppl_svoz: true, order_index: 1 },
    { ...hlavni, id: OLOMOUC, name: "Olomouc", is_default: false, code: "", pozastavena: true, order_index: 2 },
  ];
  data.inventory_warehouses = [POBOCKA, BRNO, BRNO, BRNO].map((branch_id, i) => ({ id: `w${i}`, service_id: SERVIS, name: `Regál ${i + 1}`, branch_id, order_index: i }));
  data.firmy = [
    firma(FIRMA_B, "Opravy Beta", "B", { zapis_rejstrik: "oddíl C, vložka 1", bank_account: "123/0100", platna_od: den(20, 0).slice(0, 10) }),
    firma(FIRMA_C, "Opravy Gama", "G", { ico: null, dic: null, platce_dph: false, poradi: 1 }),
    firma(FIRMA_D, "Opravy Delta", "D", { archivovana: true, poradi: 2 }),
  ];
  data.firmy_prirazeni = [{ service_id: SERVIS, zapnuto: true, platne_od: den(-20, 0).slice(0, 10), vychozi_firma_id: FIRMA_C }];
  const [a, b] = data.customers;
  data.firmy_pravidla = [
    pravidlo("p1", 1, FIRMA_B, { nazev: "Moje pravidlo", pobocky: [POBOCKA, BRNO], zakaznici: [a.id, b.id, "smazany"], jen_b2b: true, zarizeni: ["apple", "dyson_tycovy"], predani: ["osobne"] }),
    pravidlo("p2", 2, null),
    pravidlo("p3", 3, FIRMA_D, { aktivni: false, zarizeni: ["ostatni"] }),
    pravidlo("p4", 4, "smazana-firma", { predani: ["osobne"] }),
  ];
  data.service_settings = [{ id: SERVIS, service_id: SERVIS, config: { onboarding_hidden: true, companyData: { name: "Výkonnostní servis", ico: "11112222" }, firmyObratMimo: { hlavni: { [DNES.slice(0, 4)]: 650000 } } } }];
  return data;
}

async function server(page: Page): Promise<void> {
  const p: Pomery = {
    chyby: {},
    obrat: [{ firma_id: null, obrat: 1_000_000, zakazek: 1, faktur: 1 }, { firma_id: FIRMA_B, obrat: 1_750_000, zakazek: 2, faktur: 3 }, { firma_id: FIRMA_C, obrat: 1_950_000, zakazek: 12, faktur: 0 }, { firma_id: FIRMA_D, obrat: 2_100_000, zakazek: 40, faktur: 7 }],
    odhad: [{ pravidlo_id: "p1", firma_id: FIRMA_B, zakazek: 1, castka: 1500, neurceno: 0 }, { pravidlo_id: "p2", firma_id: null, zakazek: 3, castka: 9000, neurceno: 0 }, { pravidlo_id: null, firma_id: FIRMA_C, zakazek: 25, castka: 60500, neurceno: 4 }],
    vychozi: [{ od: den(-20, 0), zakazek: 3, neurceno: 2 }],
    nahled: {
      poLetech: 5, nastaveno: 5, hranice: den(-1826, 0), pocetZakazniku: 4, pocetZakazekBezKarty: 1, pocetZakazek: 6, pocetSouboru: 3,
      zakaznici: [{ id: "z1", jmeno: "Jan Starý", posledni: den(-2000, 9), zakazek: 2 }, { id: "z2", jmeno: "Petra Dávná", posledni: den(-2100, 9), zakazek: 3 }],
      zakazkyBezKarty: [{ id: "t1", jmeno: null, kod: null, posledni: den(-2200, 9) }], potvrzenoRucne: false, automatickyBezi: false,
    },
    protokol: { potvrzenoLet: null, behy: [] },
  };
  pomery.set(page, p);
  await page.route(/\/(rest\/v1|functions\/v1)\//, (route) => {
    const req = route.request(), co = new URL(req.url()).pathname.replace(/^.*\/v1\//, "");
    if (req.method() === "OPTIONS") return route.fallback();
    const vrat = (telo: unknown, status = 200) => route.fulfill({ status, headers: hlavicky, contentType: "application/json", body: JSON.stringify(telo) });
    const chyba = p.chyby[`${req.method()} ${co}`] ?? p.chyby[co];
    if (chyba) return vrat({ message: chyba, error: chyba }, 400);
    if (co === "rpc/firmy_obrat") return vrat(p.obrat);
    if (co === "rpc/firmy_pravidla_odhad") return vrat(p.odhad);
    if (co === "rpc/firmy_vychozi_prehled") return vrat(p.vychozi);
    if (co === "rpc/anonymizace_protokol") return vrat(p.protokol);
    if (co === "rpc/anonymizace_nahled") return vrat({ ...p.nahled, poLetech: (req.postDataJSON() as { p_po_letech: number }).p_po_letech });
    if (co === "gdpr-anonymizace") return vrat({ pocetZakazniku: 4, pocetZakazekBezKarty: 1, pocetSouboru: 3, smazanoSouboru: 1 });
    return route.fallback();
  });
}

const OBSAH = ".settings-obsah";
const PREVEDENO = `${OBSAH}, [role=dialog], [role=alertdialog], [role=alert], [role=status]`;
/** Jména sloupců a hodnoty z nahraného souboru, texty napsané v průchodu a příklady cizích názvů. */
const VLASTNI = ["Výkonnostní servis", "Jan Starý", "Petra Dávná", "Zkušební", "Číslo zakázky", "Přijato", "Vydáno", "Stav", "Historie stavů", "Zákazník", "Zařízení", "Popis závady", "Cena opravy", "Rozbité", "V řešení u dodavatele", "Hotová věc", "nesmysl", "Značka", "Oprava", "Cena", "Výměna baterie", "Čištění", "Náklady", "Čas", "Ostatní",
  "Přijetí zařízení do opravy, Zakázka vydána, Jméno a příjmení", "Číslo zakázky, Datum přijetí, Datum vydání, Stav, Zákazník, Telefon", "Zakázkový list",
  "Anonymizovaný zákazník", "Nejsme plátci DPH", "zapsán v živnostenském rejstříku", "zapsaná v obchodním rejstříku vedeném Krajským soudem v …, oddíl C, vložka …"];
const otevri = async (s: Scena, subsection: string) => { await s.prejdi("settings", { subsection: "service_basic" }); await s.prejdi("settings", { subsection }); };
const nahraj = async (page: Page, name: string, text: string) => { await page.locator("[role=dialog] input[type=file]").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) }); await page.waitForTimeout(400); };

prohlidka("firmy", { data: priprav, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 18 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s), p = pomery.get(page)!;
  await otevri(s, "service_firmy"); await page.waitForTimeout(500); await krok("firmy");
  const radky = page.getByTestId("firma-radek"), form = page.locator("[data-tour=firmy-formular]"), ulozit = page.locator("button[data-tour=firmy-ulozit]");
  await page.locator("button[data-tour=firmy-pridat]").click(); await krok("nova");
  await ulozit.click(); await krok("nova-prazdna");
  const pole = form.locator("input:not([type=checkbox])");
  await pole.nth(0).fill("Zkušební"); await pole.nth(1).fill("b"); await pole.nth(2).fill("123"); await form.locator("input[type=checkbox]").check();
  await ulozit.click(); await krok("nova-chyby");
  await pole.nth(1).fill("x"); await pole.nth(2).fill("");
  p.chyby["POST firmy"] = "new row violates row-level security policy"; await ulozit.click(); await krok("ulozit-prava");
  p.chyby["POST firmy"] = "violates check constraint firmy_kod_check"; await ulozit.click(); await krok("ulozit-kod");
  p.chyby = {}; await ulozit.click(); await krok("pridana");
  await radky.nth(0).locator("button").nth(0).click(); await krok("upravit");
  await ulozit.click(); await krok("ulozena");
  await radky.nth(0).locator("button").nth(1).click(); await krok("archivovana");
  await radky.nth(2).locator("button").nth(1).click(); await krok("obnovena");
  await radky.nth(1).locator("button").nth(2).click(); await krok("smazat");
  p.chyby["DELETE firmy"] = "violates foreign key constraint on table firmy_pravidla"; await potvrd(s); await krok("smazat-pravidla");
  p.chyby["DELETE firmy"] = "violates foreign key constraint"; await radky.nth(1).locator("button").nth(2).click(); await potvrd(s); await krok("smazat-doklady");
  p.chyby = {}; await radky.nth(1).locator("button").nth(2).click(); await potvrd(s); await krok("smazana");

  // Obrat a limit plátce DPH.
  const obrat = page.locator("[data-tour=firmy-obrat]");
  await obrat.scrollIntoViewIfNeeded();
  const mimo = obrat.locator("tbody input");
  await mimo.nth(1).fill("-5"); await krok("obrat-uprava");
  await klik(obrat.locator(".ui-btn--primary")); await krok("obrat-zaporny");
  await mimo.nth(1).fill("400000"); await klik(obrat.locator(".ui-btn--primary")); await page.waitForTimeout(300); await krok("obrat-ulozen");
  p.chyby["rpc/firmy_obrat"] = "service unavailable"; await obrat.locator("select").selectOption({ index: 2 }); await krok("obrat-chyba");
});

prohlidka("firmy-pravidla", { data: priprav, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 14 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), p = pomery.get(page)!;
  await otevri(s, "service_firmy"); await page.waitForTimeout(500);
  const karta = page.locator("[data-tour=firmy-pravidla]"), pravidla = page.getByTestId("pravidlo-firmy"), ulozit = page.locator("button[data-tour=firmy-pravidla-ulozit]");
  await karta.scrollIntoViewIfNeeded(); await krok("pravidla");
  await pravidla.nth(1).scrollIntoViewIfNeeded(); await krok("pravidla-dole");
  const dole = karta.locator("button.ui-btn--ghost:not(.ui-btn--icon-only)");
  await dole.filter({ visible: true }).last().click(); await page.waitForTimeout(300); await krok("odhad");
  await page.getByTestId("odhad-firem").scrollIntoViewIfNeeded(); await krok("odhad-dole");
  p.chyby["rpc/firmy_pravidla_odhad"] = "service unavailable"; await dole.filter({ visible: true }).last().click(); await page.waitForTimeout(300); await krok("odhad-chyba");
  await pravidla.nth(0).locator("input[aria-label]").nth(1).fill("Novák"); await page.waitForTimeout(600); await krok("hledat-zakaznika");
  await pravidla.nth(0).locator("[role=option]:not([disabled])").first().click();
  await karta.locator("input[type=date]").fill(""); await ulozit.click(); await krok("bez-data");
  await karta.locator("input[type=date]").fill(DNES.slice(0, 10));
  p.chyby["POST firmy_pravidla"] = "new row violates row-level security policy"; await ulozit.click(); await krok("ulozit-prava");
  p.chyby["POST firmy_pravidla"] = "violates check constraint firmy_pravidla_zarizeni_check"; await ulozit.click(); await krok("ulozit-zarizeni");
  p.chyby = {}; await ulozit.click(); await page.waitForTimeout(400); await krok("ulozeno");
  p.vychozi = [{ od: den(-20, 0), zakazek: 1, neurceno: 0 }]; await otevri(s, "service_firmy"); await karta.scrollIntoViewIfNeeded(); await krok("vychozi-jedna");
  p.vychozi = [{ od: den(-20, 0), zakazek: 12, neurceno: 0 }]; data.firmy[1].ico = "12345678"; await otevri(s, "service_firmy"); await karta.scrollIntoViewIfNeeded(); await krok("vychozi-vic");
  data.firmy_pravidla = []; data.firmy_prirazeni = []; await otevri(s, "service_firmy"); await karta.scrollIntoViewIfNeeded(); await krok("vypnute");
  await page.locator("button[data-tour=firmy-pravidla-zapnout]").click(); await krok("nove-pravidlo");
  // Rozepsaná pravidla by při odchodu vyvolala dotaz.
  await dole.filter({ visible: true }).last().click();
  p.chyby["GET firmy_pravidla"] = "service unavailable"; await otevri(s, "service_firmy"); await karta.scrollIntoViewIfNeeded(); await krok("nenacteno");
});

prohlidka("pobocky", { data: priprav, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 13 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), p = pomery.get(page)!;
  await otevri(s, "service_branches"); await page.waitForTimeout(400); await krok("pobocky");
  const form = page.locator("[data-tour=pobocky-formular]"), ulozit = page.locator("button[data-tour=pobocky-ulozit]"), seznam = page.locator("[data-tour=pobocky-seznam]");
  await page.locator("button[data-tour=pobocky-pridat]").click(); await krok("nova");
  await ulozit.click(); await krok("bez-nazvu");
  await form.locator("input").nth(0).fill("Zkušební"); await form.locator("input").nth(1).fill("zk");
  await posun(s, OBSAH); await krok("nova-dole");
  for (const [nazev, zneni] of [["kod-obsazeny", "uq_branches_code"], ["kod-spatny", "branches_code_check"], ["prava", "row-level security"]]) {
    for (const c of ["POST branches", "PATCH branches", "rpc/save_branch"]) p.chyby[c] = zneni;
    await ulozit.click(); await krok(nazev);
  }
  p.chyby = {}; await ulozit.click(); await krok("pridana");
  const brno = seznam.locator("> div").nth(1).locator("button");
  await brno.nth(1).click(); await krok("upravit");
  await ulozit.click(); await krok("ulozena");
  await brno.last().click(); await krok("smazat");
  await potvrd(s); await krok("smazana");
  data.service_entitlements.find((e) => e.module === "branches")!.quota = 3;
  await page.reload(); await page.locator('[data-tour="orders-list"]').first().waitFor();
  await otevri(s, "service_branches"); await krok("limit");
  p.chyby["GET branches"] = 'relation "public.branches" does not exist';
  await page.reload(); await page.locator('[data-tour="orders-list"]').first().waitFor();
  await otevri(s, "service_branches"); await krok("nedostupne");
});

const ZAKAZKY = [
  "Číslo zakázky;Přijato;Vydáno;Stav;Zákazník;Zařízení;Popis závady;Oprava;Cena opravy;Pozn.",
  "ZZ1;1. 2. 2025;3. 2. 2025;Hotová věc;Jan Starý;iPhone 13;Rozbité;Výměna baterie;1 200;x",
  "ZZ2;5. 2. 2025;;V řešení u dodavatele;Petra Dávná;iPad;Rozbité;Čištění;300;x",
  "ZZ2;5. 2. 2025;;V řešení u dodavatele;Petra Dávná;iPad;Rozbité;Čištění;300;x",
  ";5. 2. 2025;;;Jan Starý;iPad;;;;", "1,2E+11;5. 2. 2025;;;Jan Starý;iPad;;;;", "ZZ3;nesmysl;;;Jan Starý;iPad;;;;", "ZZ4;;;;Jan Starý;iPad;;;;",
  "ZZ5;5. 2. 2025;nesmysl;;Jan Starý;iPad;;;;", "ZZ6;5. 2. 2025;;;Jan Starý;iPad;;Čištění;nesmysl;", ";;;;;;;;;",
  ...Array.from({ length: 6 }, (_, i) => `YY${i};nesmysl;;;Jan Starý;iPad;;;;`),
].join("\n");
const CENIK = [
  "Značka;Model;Oprava;Cena;Náklady;Čas;Pozn.",
  "Apple;iPhone 13;Výměna baterie;1200;400;60 min;x", "Apple;iPhone 14;Výměna baterie;1200;400;60 min;x", "Dyson;V11;Čištění;500;0;1 h;x",
  ";iPhone 13;Čištění;500;0;1 h;x", "Apple;;Čištění;500;0;1 h;x", "Apple;iPhone 13;Čištění;nesmysl;0;1 h;x", "Apple;iPhone 13;Čištění;500;nesmysl;1 h;x", "Apple;iPhone 13;Čištění;500;0;nesmysl;x",
].join("\n");

prohlidka("migrace", { data: priprav, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 18 }, async (s) => {
  const { page, data } = s, krok = krokBezHlasek(s), p = pomery.get(page)!;
  await otevri(s, "service_migrace"); await krok("migrace");
  const tlacitka = page.locator(`${OBSAH} .ui-btn--soft`), okno = page.locator("[role=dialog]");
  p.chyby["GET customers"] = "service unavailable"; await tlacitka.nth(0).click(); await krok("zakaznici-chyba"); p.chyby = {};
  await tlacitka.nth(0).click(); await page.waitForTimeout(400);
  await nahraj(page, "zakaznici.csv", "Zákazník;Telefon\nJan Starý;+420700999111\n"); await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(400); await krok("zakaznici-hotovo");
  await okno.locator("button").last().click();

  await tlacitka.nth(1).click(); await page.waitForTimeout(400); await krok("zakazky");
  for (const i of [1, 2]) { await okno.locator(".ui-segmented button").nth(i).click(); await krok(`zakazky-predvolba-${i}`); }
  await nahraj(page, "prazdny.csv", ""); await krok("zakazky-prazdny");
  await nahraj(page, "stary.xls", "x"); await krok("zakazky-necitelny");
  await nahraj(page, "zakazky.csv", ZAKAZKY); await krok("zakazky-nahled");
  await okno.locator(".ui-btn--primary").scrollIntoViewIfNeeded(); await krok("zakazky-nahled-dole");
  const kod = okno.locator("thead select").first(), puvodni = await kod.inputValue();
  await kod.selectOption({ index: 0 }); await krok("zakazky-bez-cisla"); await kod.selectOption(puvodni);
  p.chyby["POST tickets"] = "service unavailable"; await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(500); await krok("zakazky-neulozeno"); p.chyby = {};
  await okno.locator("button").last().click();
  await tlacitka.nth(1).click(); await page.waitForTimeout(400);
  await nahraj(page, "jedna.csv", 'Číslo zakázky;Přijato;Historie stavů\nZZ9;1. 2. 2025;"1. 2. 2025;Hotová věc;Karel Horák"\n'); await krok("zakazky-jedna");
  await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(500); await krok("zakazky-hotovo");
  await okno.locator("button").last().click();
  p.chyby["GET tickets"] = "service unavailable"; await tlacitka.nth(1).click(); await page.waitForTimeout(400); await krok("zakazky-nenacteno"); p.chyby = {};
  await okno.locator("button").first().click();

  await tlacitka.nth(2).click(); await page.waitForTimeout(400); await krok("cenik");
  await nahraj(page, "cenik.csv", CENIK); await krok("cenik-nahled");
  await okno.locator(".ui-btn--primary").scrollIntoViewIfNeeded(); await krok("cenik-nahled-dole");
  const znacka = okno.locator("thead select").first(), vyznam = await znacka.inputValue();
  await znacka.selectOption({ index: 0 }); await krok("cenik-bez-znacky"); await znacka.selectOption(vyznam);
  p.chyby["POST device_brands"] = "service unavailable"; await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(500); await krok("cenik-chyba"); p.chyby = {};
  await okno.locator("button").last().click();
  await tlacitka.nth(2).click(); await page.waitForTimeout(400); await nahraj(page, "cenik.csv", CENIK);
  await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(500); await krok("cenik-hotovo");
  await okno.locator("button").last().click();
  // Katalog, ve kterém už něco je: přeskočené a rozšířené opravy.
  data.device_brands = [{ id: "b1", service_id: SERVIS, name: "Apple", order_index: 0 }];
  data.device_categories = [{ id: "k1", service_id: SERVIS, brand_id: "b1", name: "Ostatní", order_index: 0 }];
  data.device_models = [{ id: "m1", service_id: SERVIS, category_id: "k1", name: "iPhone 13", order_index: 0 }];
  data.repairs = [{ id: "r1", service_id: SERVIS, name: "Výměna baterie", price: 1200, costs: 400, estimated_time: 60, details: "", model_ids: ["m1"], order_index: 0 }];
  await tlacitka.nth(2).click(); await page.waitForTimeout(400); await nahraj(page, "cenik.csv", CENIK); await okno.locator(".ui-btn--primary").scrollIntoViewIfNeeded(); await krok("cenik-castecny");
  await okno.locator(".ui-btn--primary").click(); await page.waitForTimeout(500); await krok("cenik-rozsireny");
});

prohlidka("ochrana-udaju", { data: priprav, server, vlastni: VLASTNI, prevedeno: PREVEDENO, nejmene: 14 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s), p = pomery.get(page)!;
  await otevri(s, "service_gdpr"); await page.waitForTimeout(400); await krok("vypnuto");
  await page.locator("[data-tour=gdpr-co-se-smaze] summary").click(); await krok("co-se-smaze");
  const nahled = page.locator("button[data-tour=gdpr-nahled]"), okno = page.locator("[role=dialog]"), roky = page.locator("[data-tour=gdpr-roky] select");
  await nahled.click(); await krok("nahled-vypnuto"); await page.keyboard.press("Escape");
  await page.locator("[data-tour=gdpr-zapnout] input").click(); await krok("zapnuto");
  await nahled.click(); await krok("nahled");
  await okno.locator("input").fill("ANONYMIZOVAT");
  p.chyby["gdpr-anonymizace"] = "service unavailable"; await okno.locator(".ui-btn--danger").click(); await krok("spustit-chyba"); p.chyby = {};
  p.protokol = { potvrzenoLet: 5, behy: [
    beh("b1", -1, { zdroj: "rucne", spustil: "Karel Horák", pocetZakazniku: 4, pocetZakazekBezKarty: 1, pocetZakazek: 6, pocetSmsKonverzaci: 2, pocetSouboru: 3, souboruCeka: 2 }),
    beh("b2", -40), beh("b3", -80, { pocetZakazniku: 12, pocetZakazek: 30, pocetSmsKonverzaci: 7, pocetSouboru: 5 }), beh("b4", -120, { pocetSouboru: 1, souboruCeka: 1, chybaSouboru: "timeout" }),
  ] };
  await okno.locator(".ui-btn--danger").click(); await krok("spusteno");
  await posun(s, OBSAH); await krok("protokol");
  await roky.selectOption("4"); await krok("prisnejsi");
  p.nahled.poLetech = 4; await nahled.click(); await krok("nahled-ctyri"); await page.keyboard.press("Escape");
  p.nahled = { ...p.nahled, pocetZakazniku: 0, pocetZakazekBezKarty: 0, pocetZakazek: 0, pocetSouboru: 0, zakaznici: [], zakazkyBezKarty: [] };
  await nahled.click(); await krok("nahled-nikdo"); await page.keyboard.press("Escape");
  p.chyby["rpc/anonymizace_nahled"] = "service unavailable"; await nahled.click(); await krok("nahled-chyba");
  p.chyby["rpc/anonymizace_nastavit"] = "service unavailable"; await roky.selectOption("6"); await krok("ulozeni-chyba");
  p.chyby["GET service_settings"] = "service unavailable"; await otevri(s, "service_gdpr"); await krok("nenacteno");
});
