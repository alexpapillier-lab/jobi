import type { Page, Route } from "@playwright/test";
import { POBOCKA, SERVIS, UZIVATEL, type Tabulky } from "./mock/backend";
import { TECHNIK2, bezPohybu, cekejNaZakazky, den, klik, krokBezHlasek, prihlas, prohlidka, zakladniData, type Scena } from "./mock/preklad";

/** Překlad: předplatné, konec zkušební doby, překročený tarif a okno s platbou (docs/PREKLAD.md). */
const hlavicky = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
type Odpoved = { status?: number; telo: unknown };
const odpovedi = new WeakMap<Page, Map<string, Odpoved>>();
const RPC = (jmeno: string) => `rest/v1/rpc/${jmeno}`;
const FAKTURY = "functions/v1/jobi-faktury";
const server = async (page: Page) => {
  const o = new Map<string, Odpoved>();
  odpovedi.set(page, o);
  await page.route(/\/(rest|functions)\/v1\//, (route: Route) => {
    const req = route.request(), r = o.get(new URL(req.url()).pathname.slice(1));
    if (!r || req.method() === "OPTIONS") return route.fallback();
    return route.fulfill({ status: r.status ?? 200, headers: hlavicky, contentType: "application/json", body: JSON.stringify(r.telo) });
  });
};
const nastav = (s: Scena, cesta: string, telo: unknown, status = 200) => odpovedi.get(s.page)!.set(cesta, { telo, status });
const chybaDb = (message: string) => ({ message, code: "P0001", details: null, hint: null });

const faktura = (id: string, zmena: Record<string, unknown>) => ({ id, cislo: `2026${id}`, druh: "predplatne", obdobi: "2026-12", mesicu: 1, popis: "Business 12/2026", castka: 1490, uhrazeno: 0, vystaveno: "2026-12-01", splatnost: "2026-12-15", stav: "odeslana", zaplaceno: null, vs: id, ucet: "1/0100", obdobiOd: null, obdobiDo: null, startPoUhrade: false, ...zmena });
const FAKTURY_SERVISU = [
  faktura("0009", {}), faktura("0008", { splatnost: "2026-12-01", uhrazeno: 490 }), faktura("0007", { stav: "vystavena", druh: "doplatek", castka: 612.5 }),
  faktura("0006", { stav: "zaplacena", zaplaceno: "2026-11-03", uhrazeno: 1490 }), faktura("0005", { stav: "stornovana", druh: "jednorazova", splatnost: "2026-12-20" }), faktura("0004", { stav: "zaplacena", zaplaceno: "2026-10-03", druh: "opravna", castka: -300 }),
];
const PREDPLATNE = {
  tarif: null, aktivni: false, cenaMesicne: null, rocne: false, cenaRocne: null, slevaRocniPct: 15, pobockyNavic: 0, smsBalicky: 0, doplnky: [], doplnkyZdarma: [], cenaCenik: null, platnostDo: null, zdrojPristupu: "faktura",
  fakturacniEmail: null, zadostAt: null, rezim: "standard", zkusebniDo: null, objednanoAt: null, zrusenoK: null, zmenaDalsi: null, zaplacenoDo: null, kredit: 0, faktury: [] as unknown[],
};
const PLATI = { ...PREDPLATNE, tarif: "business", aktivni: true, cenaMesicne: 1490, cenaCenik: 1490, fakturacniEmail: "ucto@example.test", zaplacenoDo: den(40, 0), faktury: FAKTURY_SERVISU };

const PREVEDENO = ".settings-obsah, [data-hlasky], [role=dialog], [role=alertdialog]";
const VLASTNI = FAKTURY_SERVISU.map((f) => f.popis as string);
const otevri = async (s: Scena, p: Record<string, unknown> | null) => {
  nastav(s, RPC("jobi_predplatne_moje"), p);
  await s.prejdi("settings", { subsection: "service_basic" });
  await s.prejdi("settings", { subsection: "service_subscription" });
  await s.page.waitForTimeout(700);
};
const tarify = (page: Page) => page.locator('[data-tour="predplatne-tarif"] button[aria-pressed]:not([role=group] button)');
const NAHLED = RPC("jobi_predplatne_objednat");
const vyber = async (s: Scena, i: number, nahled: unknown, jmeno: string, status = 200) => {
  nastav(s, NAHLED, nahled, status);
  // Náhled se počítá po změně výběru: nejdřív na jiný tarif, pak na zvolený.
  await klik(tarify(s.page).nth((i + 1) % 3)); await klik(tarify(s.page).nth(i));
  await s.page.waitForTimeout(800);
  await krokBezHlasek(s)(jmeno);
};
const dolu = async (s: Scena, co: string) => { await s.page.locator(`[data-tour="${co}"]`).last().scrollIntoViewIfNeeded(); await s.page.waitForTimeout(150); };
const objednat = async (s: Scena, odpoved: unknown, jmeno: string, status = 200) => {
  nastav(s, FAKTURY, odpoved, status);
  await klik(s.page.locator('[data-tour="predplatne-pokracovat"]').last());
  await s.page.waitForTimeout(700);
  await krokBezHlasek(s)(jmeno);
};

const zkusebni = (dni: number) => (): Tabulky => {
  const data = zakladniData();
  data.service_entitlements.forEach((e) => { if (e.module === "access") e.valid_until = den(dni, 10, 30); });
  return data;
};

prohlidka("predplatne-objednavka", { data: zkusebni(5), server, prevedeno: `${PREVEDENO}, [role=status]`, vlastni: VLASTNI, nejmene: 17 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  await krok("prouzek-zkusebni");
  nastav(s, NAHLED, { plan: "ihned" });
  await otevri(s, PREDPLATNE);
  await krok("zkusebni");
  await dolu(s, "predplatne-tarif"); await krok("tarify");
  await dolu(s, "predplatne-doplnky"); await krok("doplnky");
  await dolu(s, "predplatne-pokracovat"); await krok("rozpis");
  await objednat(s, {}, "bez-emailu");
  await page.locator('[data-tour="predplatne-tarif"] input[type=email]').fill("ucto@example.test");
  await vyber(s, 0, { plan: "zadost" }, "starter");
  const cisla = page.locator('[data-tour="predplatne-tarif"] input[type=number]');
  await cisla.last().fill("3");
  for (const d of await page.locator('[data-tour="predplatne-doplnky"] input:enabled').all()) await klik(d);
  await page.waitForTimeout(600);
  await krok("starter-doplnky");
  await dolu(s, "predplatne-pokracovat"); await krok("starter-doporuceni");
  await vyber(s, 1, { plan: "ihned" }, "business");
  await cisla.first().fill("2"); await page.waitForTimeout(600);
  await dolu(s, "predplatne-rozpis"); await krok("business-navic");
  await klik(page.locator('[data-tour="predplatne-tarif"] [role=group] button[aria-pressed]').nth(1)); await page.waitForTimeout(600);
  await dolu(s, "predplatne-tarif"); await krok("rocne");
  await dolu(s, "predplatne-pokracovat"); await krok("rocne-rozpis");
  await vyber(s, 2, { plan: "ihned" }, "enterprise");
  await vyber(s, 1, chybaDb("Nejdřív prosím uhraďte fakturu po splatnosti."), "nahled-chyba", 400);
  await vyber(s, 0, chybaDb("Jobi Web nelze k tarifu Starter dokoupit."), "nahled-chyba-doplnek", 400);
  await vyber(s, 1, { plan: "ihned" }, "nahled-zpet");
  await objednat(s, { error: "Neplatný e-mail pro faktury." }, "objednat-chyba", 400);
  await objednat(s, {}, "objednat-chyba-serveru", 502);
  await objednat(s, { ok: true, plan: "ihned" }, "objednano");
  await objednat(s, { ok: true, plan: "ihned", cislo: "20260010" }, "objednano-cislo");
  await objednat(s, { ok: true, plan: "zadost" }, "zadost");
  await otevri(s, { ...PREDPLATNE, tarif: "starter", cenaMesicne: 789, cenaCenik: 789, doplnky: ["web"], zadostAt: den(-1, 9), objednanoAt: den(-1, 9) });
  await krok("ceka-na-fakturu");
});

prohlidka("predplatne-plati", { data: zakladniData, server, prevedeno: PREVEDENO, vlastni: VLASTNI, nejmene: 16 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  await otevri(s, null);
  await krok("bez-omezeni");
  await otevri(s, PLATI);
  await krok("plati");
  await page.locator(".settings-obsah").last().evaluate((e) => e.querySelector("[data-tour=predplatne-stav]")?.nextElementSibling?.scrollIntoView());
  await krok("faktury");
  const pdf = page.locator('[data-tour="predplatne-stav"] + * button').first();
  nastav(s, FAKTURY, { error: "Faktura je stornovaná." }, 404); await klik(pdf); await page.waitForTimeout(500); await krok("pdf-chyba");
  nastav(s, FAKTURY, {}, 500); await klik(pdf); await page.waitForTimeout(500); await krok("pdf-chyba-serveru");
  const akce = page.locator('[data-tour="predplatne-stav"] button');
  // Změna tarifu
  nastav(s, NAHLED, { plan: "beze_zmeny" });
  await klik(akce.first()); await page.waitForTimeout(800);
  await dolu(s, "predplatne-tarif"); await krok("zmena");
  await dolu(s, "predplatne-pokracovat"); await krok("zmena-beze-zmeny");
  await vyber(s, 2, { plan: "doplatek", doplatek: 612.5, zaplacenoDo: den(40, 0) }, "doplatek");
  await objednat(s, { error: "Čeká na úhradu doplatek za předchozí změnu. Po jeho zaplacení můžete tarif měnit dál." }, "doplatek-chyba", 400);
  await objednat(s, { ok: true, plan: "doplatek", cislo: "20260011" }, "doplatek-hotovo");
  for (const [plan, i, jmeno] of [["od_dalsiho", 0, "snizeni"], ["zadost", 2, "zadost"]] as const) {
    await klik(akce.first()); await page.waitForTimeout(400);
    await vyber(s, i, { plan, odDne: "2027-01-18" }, jmeno);
    await objednat(s, { ok: true, plan }, `${jmeno}-hotovo`);
  }
  // Zrušení a obnovení
  const RUS = RPC("jobi_predplatne_zrusit");
  nastav(s, RUS, chybaDb("Předplatné ruší vlastník nebo admin servisu."), 400);
  // Dotaz je okno prohlížeče: jeho text se na chvíli vypíše do stránky, ať ho porovnání vidí.
  let dotaz = "";
  page.on("dialog", (d) => { dotaz = d.message(); void d.accept(); });
  await klik(akce.nth(1)); await page.waitForTimeout(500);
  await page.evaluate((t) => { const e = document.createElement("p"); e.setAttribute("role", "alertdialog"); e.id = "dotaz"; e.textContent = t; document.body.append(e); }, dotaz);
  await krok("zrusit-chyba");
  await page.evaluate(() => document.getElementById("dotaz")?.remove());
  nastav(s, RUS, { zruseno: true, k: "2027-01-18" });
  nastav(s, RPC("jobi_predplatne_moje"), { ...PLATI, zrusenoK: "2027-01-18", kredit: 250 });
  await klik(akce.nth(1)); await page.waitForTimeout(700); await krok("zruseno");
  nastav(s, RUS, { zruseno: false });
  await klik(akce.first()); await page.waitForTimeout(700); await krok("obnoveno");
  // Roční platba, individuální cena, doplněk zdarma, snížení od dalšího období
  s.data.service_entitlements.forEach((e) => { if (e.module === "sms") e.quota = 600; if (e.module === "branches") e.quota = 3; });
  await otevri(s, { ...PLATI, rocne: true, cenaMesicne: 1200, cenaRocne: 12240, cenaCenik: 1980, doplnky: ["api"], doplnkyZdarma: ["api"], pobockyNavic: 2, smsBalicky: 3, zmenaDalsi: { tarif: "starter", pobocky: 0, sms: 0, doplnky: [], rocne: true }, fakturacniEmail: null, platnostDo: den(60, 0), faktury: [] });
  await krok("individualni");
  await klik(akce.first()); await page.waitForTimeout(800);
  await dolu(s, "predplatne-pokracovat"); await krok("individualni-zmena");
});

const zamceno = async (s: Scena) => { await s.page.reload(); await s.page.locator("h1").first().waitFor({ timeout: 20_000 }); await bezPohybu(s.page); await s.page.waitForTimeout(500); };
prohlidka("konec-zkusebni", { data: () => { const d = zkusebni(-2)(); return d; }, server, bezPrihlaseni: true, prevedeno: "body", vlastni: ["vykon@jobi.test"], nejmene: 9 }, async (s) => {
  const { page, krok } = s;
  await prihlas(page);
  await page.locator("h1").first().waitFor({ timeout: 20_000 }); await page.waitForTimeout(700);
  await krok("konec");
  const volby = page.locator("button[aria-pressed]"), email = page.locator("input[type=email]"), odeslat = page.locator("label ~ div, input").last().locator("xpath=following::button[1]");
  await klik(volby.nth(1)); await klik(volby.nth(2)); await krok("starter-rocne");
  await klik(volby.nth(4)); await krok("enterprise-rocne");
  await email.fill("spatne"); await klik(odeslat); await krok("bez-emailu");
  await email.fill("ucto@example.test");
  nastav(s, FAKTURY, { error: "Předplatné objednává vlastník nebo admin servisu." }, 400);
  await klik(odeslat); await page.waitForTimeout(400); await krok("chyba");
  nastav(s, FAKTURY, { ok: true, plan: "zadost" });
  await klik(odeslat); await page.waitForTimeout(400); await krok("odeslano-rocne");
  nastav(s, RPC("jobi_predplatne_moje"), { ...PREDPLATNE, tarif: "starter", zadostAt: den(-1, 9) });
  await zamceno(s); await krok("ceka");
  // Víc servisů a technik, který tarif nevybírá.
  const servisy = (role: string) => ({ services: [{ service_id: SERVIS, service_name: "Výkonnostní servis", role }, { service_id: "99999999-9999-4999-8999-999999999999", service_name: "Opravna Růžek", role }] });
  nastav(s, "functions/v1/services-list", servisy("owner"));
  await zamceno(s); await krok("vic-servisu");
  nastav(s, "functions/v1/services-list", servisy("member"));
  s.data.service_memberships[0].role = "member";
  await zamceno(s); await krok("technik");
});

const LIMITY = {
  limitClenu: 1, limitPobocek: 1, aktivnichClenu: 3, aktivnichPobocek: 3, vLimitu: false, jsemPozastaveny: false, smimVybirat: true,
  clenove: [{ userId: UZIVATEL, role: "owner", pozastaveno: false, jmeno: "Karel Horák", email: "vykon@jobi.test" }, { userId: TECHNIK2, role: "member", pozastaveno: false, jmeno: null, email: "eva@example.test" }, { userId: "u3", role: "admin", pozastaveno: false, jmeno: null, email: null }],
  pobocky: [{ id: POBOCKA, nazev: "Hlavní pobočka", vychozi: true, pozastavena: false }, { id: "p2", nazev: "Brno", vychozi: false, pozastavena: false }, { id: "p3", nazev: "Plzeň", vychozi: false, pozastavena: false }],
};
prohlidka("nad-limitem", { data: zakladniData, server, prevedeno: "[role=status], [role=dialog], [data-pozastaveny]", vlastni: ["Brno", "Plzeň"], nejmene: 10 }, async (s) => {
  const { page, krok } = s;
  const nacti = async (l: unknown) => { nastav(s, RPC("servis_limity"), l); await page.reload(); await cekejNaZakazky(page); await bezPohybu(page); await page.waitForTimeout(600); };
  const D = "[role=dialog]", otevriVyber = async () => { await klik(page.locator("[role=status] button").last()); await page.locator(D).waitFor(); };
  await nacti({ ...LIMITY, smimVybirat: false }); await krok("prouzek-technik");
  await nacti(LIMITY); await krok("prouzek-vlastnik");
  await otevriVyber(); await krok("vyber-jeden");
  const pole = page.locator(`${D} input[type=checkbox]`);
  await klik(pole.nth(1)); await krok("moc-clenu");
  await klik(pole.nth(0)); await krok("bez-vlastnika");
  await klik(pole.nth(0)); await klik(pole.nth(1)); await klik(pole.nth(4)); await krok("moc-pobocek");
  await klik(pole.nth(4));
  nastav(s, RPC("servis_vyber_aktivni"), chybaDb("Vybraný člen do servisu nepatří."), 400);
  await klik(page.locator(`${D} button`).first()); await page.waitForTimeout(400); await krok("chyba");
  for (const [n, jmeno] of [[2, "vyber-dva"], [5, "vyber-pet"]] as const) {
    const clenove = [...LIMITY.clenove, ...Array.from({ length: n }, (_, i) => ({ userId: `x${i}`, role: "member", pozastaveno: false, jmeno: "Eva", email: null }))];
    const pobocky = [...LIMITY.pobocky, ...Array.from({ length: n }, (_, i) => ({ id: `y${i}`, nazev: "Brno", vychozi: false, pozastavena: false }))];
    await nacti({ ...LIMITY, limitClenu: n, limitPobocek: n, aktivnichClenu: clenove.length, aktivnichPobocek: pobocky.length, clenove, pobocky });
    await otevriVyber(); await krok(jmeno);
    await klik(pole.nth(n)); await krok(`${jmeno}-moc-clenu`);
    await klik(pole.nth(n)); await klik(pole.nth(clenove.length + n)); await krok(`${jmeno}-moc-pobocek`);
  }
  await nacti({ ...LIMITY, limitClenu: null }); await otevriVyber(); await krok("jen-pobocky");
  await nacti({ ...LIMITY, limitPobocek: null }); await otevriVyber(); await krok("jen-clenove");
  // Pozastavený člen vidí jen vysvětlení.
  nastav(s, RPC("servis_limity"), { ...LIMITY, jsemPozastaveny: true });
  await page.reload(); await page.locator("h1").first().waitFor({ timeout: 20_000 }); await bezPohybu(page); await page.waitForTimeout(500);
  await page.locator("h1").first().evaluate((e) => e.parentElement!.setAttribute("data-pozastaveny", ""));
  await krok("pozastaveny");
});

prohlidka("platba-servisu", { data: zakladniData, server, bezPrihlaseni: true, prevedeno: "[data-platba-servisu], [data-hlasky]", nejmene: 6 }, async (s) => {
  const { page } = s, krok = krokBezHlasek(s);
  const platba = { nazev: "Ukázka", castka: 1490, obdobi: "2026-12", splatnost: "2026-12-09", dniPoSplatnosti: 0, ucet: "19-2000145399/0800", vs: "202612001" };
  nastav(s, RPC("platba_meho_servisu"), platba);
  await prihlas(page); await cekejNaZakazky(page); await bezPohybu(page);
  const okno = page.locator("[data-platba-servisu]");
  await okno.waitFor(); await krok("dnes");
  for (const [dni, castka] of [[1, 1490], [3, 1500.5], [8, 12240]]) {
    nastav(s, RPC("platba_meho_servisu"), { ...platba, dniPoSplatnosti: dni, splatnost: `2026-12-0${9 - dni}`, castka, ...(dni === 8 ? { ucet: null, vs: null } : {}) });
    await page.reload(); await okno.waitFor({ timeout: 20_000 }); await cekejNaZakazky(page); await bezPohybu(page);
    await krok(`po-${dni}`);
  }
  const ZAPLACENO = RPC("platba_nahlasit_zaplaceno");
  nastav(s, ZAPLACENO, chybaDb("Platbu nahlašuje vlastník nebo admin servisu."), 400);
  await klik(okno.locator("button").last()); await page.waitForTimeout(400); await krok("nahlaseni-chyba");
  nastav(s, ZAPLACENO, null);
  await klik(okno.locator("button").last()); await page.waitForTimeout(400); await krok("nahlaseno");
});
