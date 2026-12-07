import { describe, expect, it } from "vitest";
import type { SouhrnServisu } from "../prehled";
import { FUNKCE, FUNKCE_PODLE_ID, PRAZDNA_FAKTA, vyhodnot } from "../analytika/funkce";
import type { PohybMrr, Ziskovost } from "../ekonomika/model";
import {
  aktualniFaze, cacLtv, casFaze, hodnotAktivitu, kamInvestovat, klicMiry, kohorty, median, nezavisliZakaznici, otevreneChybyPoServisech, poklesAktivnichDni,
  prehledZdravi, reportCsv, reportMarkdown, roadmapa, rozlozeniFazi, sestavPorovnani, sestavReport, seznamPozadavku, skupinyPodleVelikosti, stromPozadavku,
  trychtyrFunkci, velikost, zdraviServisu, zkontrolujOznameni, zkontrolujPozadavek,
  type Milniky, type NavrhOznameni, type Pozadavek, type PouzitiServisu, type TydenniRada, type VstupReportu, type VstupZdravi, type ZdrojFeedbacku,
} from "./model";
import { hraniceMesicu, mesicTed } from "./data";

const TED = new Date("2026-12-07T12:00:00Z");
const souhrn = (z: Partial<SouhrnServisu> = {}): SouhrnServisu => ({
  id: "s1", nazev: "Servis", obchod: "platici", obchodni: true, tarif: "Start", cenaMesicne: 990, zkusebniDo: null, platba: "zaplaceno", platbaOverit: false, dniPoSplatnosti: 0,
  zakazky30: 40, zakazkyPred30: 40, posledniZakazka: null, aktivita: "aktivni", clenu: 2, modulu: 0, chyb24h: 0, chybiFakturacni: [], ...z,
} as SouhrnServisu);
const milnik = (z: Partial<Milniky> = {}): Milniky => ({
  serviceId: "s1", aktivni: true, zalozen: "2025-01-10T10:00:00Z", registrace: "2025-01-09T10:00:00Z", prvniZakazka: null, prvniDokoncena: null, pravidelneOd: null,
  prvniPlatba: null, placenyOd: null, ukoncenoK: null, nastaveniHotovo: null, telemetrie: false, ...z,
});
const rada = (zalozene: number[], aktivniDny?: number[]): TydenniRada => ({ zalozene, dokoncene: zalozene.map(() => 0), aktivniDny: aktivniDny ?? zalozene.map(() => 0) });
const vstup = (z: Partial<VstupZdravi> = {}): VstupZdravi => ({
  ted: TED, rady: new Map(), milniky: new Map([["s1", milnik()]]), pouziti: new Map(), onboardingChybi: new Map(), chyby7: new Map(), naroky: new Map(), feedbackChyby: new Map(), crm: null, ...z,
});
const tydny = (n: number, x: number) => Array(n).fill(x) as number[];

describe("aktivita proti vlastní historii", () => {
  it("nový servis se trendem nehodnotí", () => {
    expect(hodnotAktivitu([...tydny(5, 10), 0, 0], 40)).toEqual({ druh: "novy", tydnu: 5 });
  });
  it("malý provoz (obvykle < 1 zakázka týdně) není pokles", () => {
    expect(hodnotAktivitu([...tydny(20, 0.5), 0, 0], 400).druh).toBe("malo_dat");
  });
  it("pokles pod polovinu obvyklého týdne", () => {
    const h = hodnotAktivitu([...tydny(20, 10), 2, 3], 400);
    expect(h).toMatchObject({ druh: "pokles", obvykle: 10, ted: 2.5, sezonni: null });
  });
  it("u obvykle < 3 zakázek týdně se pokles nehlásí (malá čísla)", () => {
    expect(hodnotAktivitu([...tydny(20, 2), 0, 1], 400).druh).toBe("ok");
  });
  it("3 týdny bez zakázky = zastavení", () => {
    expect(hodnotAktivitu([...tydny(20, 4), 0, 0, 0], 400)).toMatchObject({ druh: "zastaveni", tydnu: 3 });
  });
  it("nuly před založením servisu nesnižují obvyklý týden", () => {
    // Servis je 10 týdnů starý: týdny před založením (nuly) se do základu nepočítají.
    const h = hodnotAktivitu([...tydny(10, 0), ...tydny(10, 6)], 70);
    expect(h).toMatchObject({ druh: "ok", obvykle: 6 });
  });
  it("sezónní pokles (loni stejně) je označený", () => {
    const r = tydny(70, 10);
    r[70 - 54] = 2; r[70 - 53] = 2; // loni ve stejných 2 týdnech
    r[68] = 2; r[69] = 3;
    const h = hodnotAktivitu(r, 600);
    expect(h.druh).toBe("pokles");
    expect(h.druh === "pokles" && h.sezonni).toEqual({ loni: 2, loniObvykle: 10 });
  });
  it("pokles aktivních dní jen s dostatkem historie", () => {
    expect(poklesAktivnichDni([...tydny(12, 5), 1, 1, 2, 1], 400)).toEqual({ obvykle: 5, ted: 1.25 });
    expect(poklesAktivnichDni([...tydny(12, 5), 1, 1, 2, 1], 50)).toBeNull();
    expect(poklesAktivnichDni([...tydny(12, 1), 0, 0, 0, 0], 400)).toBeNull();
  });
});

describe("zdraví zákazníka – vysvětlitelné signály", () => {
  it("bez signálu nikdy není rizikový", () => {
    const z = zdraviServisu(souhrn(), vstup({ rady: new Map([["s1", rada(tydny(70, 10))]]) }));
    expect(z.signaly).toEqual([]);
    expect(z.stav).toBe("ok");
  });
  it("nový zákazník: hrubý pokles 30 dní se nahradí omezením", () => {
    const z = zdraviServisu(souhrn({ zakazky30: 2, zakazkyPred30: 20 }), vstup({ rady: new Map([["s1", rada(tydny(70, 0))]]), milniky: new Map([["s1", milnik({ zalozen: "2026-11-20T10:00:00Z" })]]) }));
    expect(z.signaly.some((s) => s.oblast === "aktivita")).toBe(false);
    expect(z.omezeni).toMatch(/Nový zákazník/);
  });
  it("neobvyklý pokles má důvod v číslech a pravidlo", () => {
    const z = zdraviServisu(souhrn(), vstup({ rady: new Map([["s1", rada([...tydny(68, 10), 2, 3])]]) }));
    const s = z.signaly.find((x) => x.id === "pokles-obvykly")!;
    expect(s.vaha).toBe("pozor");
    expect(s.duvod).toContain("2,5");
    expect(s.duvod).toContain("obvykle 10");
    expect(s.pravidlo).toBeTruthy();
    expect(z.stav).toBe("pozor");
  });
  it("platící, který přestal zakládat, je problém", () => {
    const z = zdraviServisu(souhrn(), vstup({ rady: new Map([["s1", rada([...tydny(67, 5), 0, 0, 0])]]) }));
    expect(z.signaly.find((x) => x.id === "zastaveni")?.vaha).toBe("problem");
  });
  it("přestal používat zaplacenou funkci = pozor, nezaplacenou = info", () => {
    const sms = FUNKCE_PODLE_ID.sms;
    const pouziti: PouzitiServisu = new Map([["s1", new Map([[klicMiry("sms", sms.mira.id), { pocet: 40, prvni: "2026-05-01T10:00:00Z", posledni: "2026-10-01T10:00:00Z" }]])]]);
    const zaplaceno = zdraviServisu(souhrn(), vstup({ pouziti, naroky: new Map([["s1", new Set(["sms"])]]) }));
    expect(zaplaceno.signaly.find((x) => x.id === "prestal-sms")?.vaha).toBe("pozor");
    const bez = zdraviServisu(souhrn(), vstup({ pouziti }));
    expect(bez.signaly.find((x) => x.id === "prestal-sms")?.vaha).toBe("info");
    expect(bez.stav).toBe("info");
  });
  it("onboarding se hlásí až týden po založení", () => {
    const chybi = new Map([["s1", ["kontakt"]]]);
    expect(zdraviServisu(souhrn(), vstup({ onboardingChybi: chybi, milniky: new Map([["s1", milnik({ zalozen: "2026-12-03T10:00:00Z" })]]) })).signaly.some((x) => x.id === "onboarding")).toBe(false);
    expect(zdraviServisu(souhrn(), vstup({ onboardingChybi: chybi })).signaly.some((x) => x.id === "onboarding")).toBe(true);
  });
  it("chyby za 7 dní, nahlášená chyba z Feedbacku a CRM požadavky", () => {
    const z = zdraviServisu(souhrn(), vstup({
      chyby7: new Map([["s1", 20]]),
      feedbackChyby: new Map([["s1", [{ nazev: "Tisk padá", prijato: "2026-11-01" }]]]),
      crm: { otevrenePozadavky: new Map([["s1", { pocet: 2, nejstarsi: "2026-12-05" }]]) },
    }));
    expect(z.signaly.map((s) => s.id)).toEqual(expect.arrayContaining(["chyby-7d", "feedback-Tisk padá", "crm-pozadavky"]));
    expect(z.signaly.find((s) => s.id === "crm-pozadavky")?.vaha).toBe("info");
  });
  it("interní servis se nehodnotí", () => {
    const z = zdraviServisu(souhrn({ obchod: "interni", obchodni: false }), vstup({ rady: new Map([["s1", rada([...tydny(67, 5), 0, 0, 0])]]) }));
    expect(z.signaly).toEqual([]);
  });
  it("přehled: pozornost jen s pozor/problém, noví zvlášť", () => {
    const a = zdraviServisu(souhrn({ id: "a", platba: "po_splatnosti", dniPoSplatnosti: 5 }), vstup());
    const b = zdraviServisu(souhrn({ id: "b" }), vstup());
    const c = zdraviServisu(souhrn({ id: "c", obchod: "interni", obchodni: false, platba: "po_splatnosti" }), vstup());
    const p = prehledZdravi([a, b, c]);
    expect(p.pozornost.map((x) => x.servis.id)).toEqual(["a"]);
    expect(p.bez.map((x) => x.servis.id)).toEqual(["b"]);
    expect(p.celkem).toBe(2);
  });
});

describe("porovnání servisů", () => {
  const ziskovost = (id: string, prijmy: number): Ziskovost => ({
    serviceId: id, nazev: id, interni: false, tarif: prijmy, moduly: 0, individualni: 0, jednorazove: 0, provize: 0, prijmy, prijato: prijmy,
    primeDolozene: 100, primeOdhad: { celkem: 50, chybiSazby: [] } as unknown as Ziskovost["primeOdhad"], prispevek: prijmy - 150, marze: (prijmy - 150) / prijmy, sdilene: 0, vysledek: 0, spotreba: null, smsVyuziti: null, slozeniOdhadem: false,
  });
  const souhrny = [souhrn({ id: "a", zakazky30: 150 }), souhrn({ id: "b", zakazky30: 10, obchod: "zkusebni" }), souhrn({ id: "c", zakazky30: 120 }), souhrn({ id: "i", obchod: "interni", obchodni: false, zakazky30: 500 })];
  const zaklad = {
    souhrny, obdobi: { od: "2026-11-01T00:00:00Z", doEx: "2026-12-01T00:00:00Z", nazev: "listopad 2026", obsahujeDnes: false },
    aktivita: new Map([["a", { zalozene: 160, dokoncene: 150, aktivniDny: 22, aktivniClenove: 4, ukony: 900 }], ["c", { zalozene: 100, dokoncene: 90, aktivniDny: 20, aktivniClenove: 3, ukony: 500 }]]),
    pouziti: new Map([["a", new Map([[klicMiry("sms", FUNKCE_PODLE_ID.sms.mira.id), { pocet: 30, prvni: null, posledni: null }]])]]),
    spotreba: new Map([["a", { smsSegmenty: 40, ulozisteBajtu: 1024 ** 3 }]]),
    ziskovost: new Map([["a", ziskovost("a", 990)], ["c", ziskovost("c", 1990)]]),
    chyby: new Map([["a", 3]]),
    milniky: new Map([["b", milnik({ serviceId: "b", zalozen: "2026-11-15T10:00:00Z" })]]),
    nakladyNeuplne: [],
  };
  it("stejné období a výpočty, chybějící = nula jen tam, kde nula opravdu je", () => {
    const [a, b] = sestavPorovnani({ ...zaklad, ids: ["a", "b"] });
    expect(a.aktivita?.zalozene).toBe(160);
    expect(a.funkce).toEqual(["sms"]);
    expect(a.smsSegmenty).toBe(40);
    expect(a.ulozisteGb).toBe(1);
    expect(a.prijmy).toBe(990);
    expect(a.primeNaklady).toBe(150);
    expect(a.chyb).toBe(3);
    expect(a.velikost).toBe("velka");
    // b nemá aktivitu ani ziskovost – aktivita 0 (agregace proběhla), peníze 0 s vysvětlením.
    expect(b.aktivita?.zalozene).toBe(0);
    expect(b.prijmy).toBe(0);
    expect(b.omezeni.join(" ")).toMatch(/Založen 2026-11-15/);
    expect(b.omezeni.join(" ")).toMatch(/nula není ztráta/);
  });
  it("nenačtený zdroj je null, ne nula", () => {
    const [a] = sestavPorovnani({ ...zaklad, aktivita: null, ziskovost: null, chyby: null, ids: ["a"] });
    expect(a.aktivita).toBeNull();
    expect(a.prijmy).toBeNull();
    expect(a.chyb).toBeNull();
  });
  it("interní servis má omezení a do skupin nepatří", () => {
    const radky = sestavPorovnani({ ...zaklad, ids: ["a", "c", "i"] });
    expect(radky[2].omezeni.join(" ")).toMatch(/Interní/);
    const g = skupinyPodleVelikosti(radky);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ velikost: "velka", servisu: 2 });
    expect(g[0].mediany.zalozene).toBe(130);
  });
  it("medián a velikost", () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(velikost(null)).toBeNull();
    expect([velikost(19), velikost(20), velikost(100)]).toEqual(["mala", "stredni", "velka"]);
  });
});

describe("adopce: trychtýř a kam investovat", () => {
  const fakta = (sms: boolean) => ({ ...PRAZDNA_FAKTA, naroky: new Set(sms ? ["sms"] : []), smsCislo: sms, smsAutomaci: 0 });
  const servis = (sms: boolean, pouzil: number) => FUNKCE.map((f) => vyhodnot(f, fakta(sms), { pocet: f.id === "sms" ? pouzil : 0, posledni: null }));
  it("trychtýř počítá servisy, ne jednotky", () => {
    const t = trychtyrFunkci([servis(true, 100), servis(true, 0), servis(false, 0)]).find((x) => x.funkceId === "sms")!;
    expect(t).toMatchObject({ opravnene: 2, aktivovane: 2, nakonfigurovane: 0, pouzivane: 1 });
  });
  it("zapnuto bez použití a malá data", () => {
    const servisy = [...Array(4)].map(() => servis(true, 0)).concat([servis(true, 5)]);
    const inv = kamInvestovat(trychtyrFunkci(servisy), null, []);
    expect(inv.find((x) => x.funkceId === "sms")?.doporuceni).toBe("aktivace_bez_pouziti");
    const male = kamInvestovat(trychtyrFunkci([servis(true, 1)]), null, []);
    expect(male.find((x) => x.funkceId === "sms")?.doporuceni).toBe("malo_dat");
    expect(male.some((x) => x.funkceId === "zakazky")).toBe(false);
  });
  it("trend klesá/roste z posledního celého měsíce proti měsíci o 3 dříve", () => {
    const servisy = [...Array(10)].map(() => servis(true, 3));
    const mesice = ["2026-08", "2026-09", "2026-10", "2026-11", "2026-12"];
    const k = klicMiry("sms", FUNKCE_PODLE_ID.sms.mira.id);
    const klesa = kamInvestovat(trychtyrFunkci(servisy), new Map([[k, new Map([["2026-08", 10], ["2026-11", 6]])]]), mesice);
    expect(klesa.find((x) => x.funkceId === "sms")).toMatchObject({ doporuceni: "klesa", trend: { ted: 6, pred3: 10 } });
    const roste = kamInvestovat(trychtyrFunkci(servisy), new Map([[k, new Map([["2026-08", 4], ["2026-11", 9]])]]), mesice);
    expect(roste.find((x) => x.funkceId === "sms")?.doporuceni).toBe("roste");
  });
});

describe("onboarding a konverze z doložených časů", () => {
  it("fáze bez dat je neměřeno, nikdy dopočet", () => {
    expect(casFaze(milnik(), "konfigurace", TED)).toBe("nemereno");
    expect(casFaze(milnik({ telemetrie: true, nastaveniHotovo: "2025-01-11T10:00:00Z" }), "konfigurace", TED)).toBe("2025-01-11T10:00:00Z");
    expect(casFaze(milnik({ ukoncenoK: "2027-01-31" }), "ukonceni", TED)).toBeNull();
  });
  it("aktuální fáze: poslední dosažená, ukončení přednost", () => {
    expect(aktualniFaze(milnik({ prvniZakazka: "2025-01-12T10:00:00Z" }), TED)).toBe("prvni_zakazka");
    expect(aktualniFaze(milnik({ prvniZakazka: "2025-01-12T10:00:00Z", ukoncenoK: "2026-06-30" }), TED)).toBe("ukonceni");
    expect(aktualniFaze(milnik({ zalozen: null, registrace: null }), TED)).toBeNull();
  });
  it("kohorty: celkem a do 30 dní, konfigurace bez telemetrie null", () => {
    const k = kohorty([
      milnik({ serviceId: "a", zalozen: "2026-10-02T10:00:00Z", prvniZakazka: "2026-10-05T10:00:00Z", prvniPlatba: "2026-12-01" }),
      milnik({ serviceId: "b", zalozen: "2026-10-20T10:00:00Z", prvniZakazka: "2026-12-01T10:00:00Z" }),
      milnik({ serviceId: "c", zalozen: "2026-11-20T10:00:00Z" }),
    ], TED);
    expect(k.map((x) => x.mesic)).toEqual(["2026-10", "2026-11"]);
    expect(k[0].servisu).toBe(2);
    expect(k[0].dosazeno.prvni_zakazka).toEqual({ kdykoli: 2, do30: 1 });
    expect(k[0].dosazeno.placeny).toEqual({ kdykoli: 1, do30: 0 });
    expect(k[0].dosazeno.konfigurace).toBeNull();
    expect(k[0].dniKPrvniZakazce).toBe(22.5); // medián 3 a 42 dní
    expect(k[1].nedozrala).toBe(true);
    const r = rozlozeniFazi([milnik(), milnik({ prvniZakazka: "2025-01-12T10:00:00Z" })], TED);
    expect(r.servis).toBe(1);
    expect(r.prvni_zakazka).toBe(1);
  });
  it("CAC/LTV jen s dostatkem dat", () => {
    const p = (mesic: string, z: Partial<PohybMrr> = {}): PohybMrr => ({ mesic, mrr: 10000, platicich: 10, nove: 0, rozsireni: 0, snizeni: 0, odchod: 0, cisty: 0, novychServisu: 1, ukoncenych: 0, ...z });
    const kratke = cacLtv({ pohyby: [p("2026-11")], marketing6: 6000, arpa: 1000, podilPrimych: 0.1 });
    expect(kratke.dostupne).toBe(false);
    const bezChurnu = cacLtv({ pohyby: ["06", "07", "08", "09", "10", "11"].map((m) => p(`2026-${m}`)), marketing6: 6000, arpa: 1000, podilPrimych: 0.1 });
    expect(bezChurnu.dostupne === false && bezChurnu.duvody.join(" ")).toMatch(/žádný odchod/);
    const ok = cacLtv({ pohyby: ["06", "07", "08", "09", "10", "11"].map((m, i) => p(`2026-${m}`, { ukoncenych: i === 0 ? 3 : 0 })), marketing6: 6000, arpa: 1000, podilPrimych: 0.1 });
    expect(ok.dostupne).toBe(true);
    if (ok.dostupne) {
      expect(ok.cac).toBe(1000);
      expect(ok.ltv).toBeCloseTo((1000 * 0.9) / (3 / 60));
    }
  });
});

describe("Feedback Center", () => {
  const poz = (id: string, z: Partial<Pozadavek> = {}): Pozadavek => ({ id, typ: "funkce", nazev: id, popis: null, priorita: "stredni", stav: "novy", prijato: "2026-11-01", poznamka: null, githubUrl: null, roadmapa: null, sloucenDo: null, sloucenDuvod: null, createdAt: "2026-11-01T10:00:00Z", ...z });
  const zdroj = (id: string, pozadavekId: string, z: Partial<ZdrojFeedbacku> = {}): ZdrojFeedbacku => ({ id, pozadavekId, serviceId: null, zakaznik: null, kanal: "email", prijato: "2026-11-01", poznamka: null, zruseno: false, ...z });
  const vse = [poz("A", { priorita: "vysoka" }), poz("B", { sloucenDo: "A" }), poz("C", { sloucenDo: "B" }), poz("D"), poz("E", { stav: "hotovo", roadmapa: "ted" })];
  const zdroje = [
    zdroj("1", "A", { serviceId: "s1" }), zdroj("2", "B", { serviceId: "s1" }), zdroj("3", "C", { serviceId: "s2" }),
    zdroj("4", "C", { zakaznik: "Pan Novák" }), zdroj("5", "A", { zakaznik: "pan novák " }), zdroj("6", "A", { serviceId: "s3", zruseno: true }),
    zdroj("7", "D", { serviceId: "s9" }), zdroj("8", "D", { serviceId: "s8" }),
  ];
  it("strom sloučených a nezávislí zákazníci (bez zrušených, jména bez duplicit)", () => {
    expect(stromPozadavku("A", vse).map((p) => p.id).sort()).toEqual(["A", "B", "C"]);
    expect(nezavisliZakaznici("A", vse, zdroje)).toMatchObject({ pocet: 3, servisy: ["s1", "s2"] });
  });
  it("seznam: jen hlavní, otevřené první, priorita, pak počet zákazníků", () => {
    const s = seznamPozadavku(vse, zdroje);
    expect(s.map((p) => p.id)).toEqual(["A", "D", "E"]);
    expect(s[0]).toMatchObject({ zakazniku: 3, sloucenych: 2 });
  });
  it("roadmapa a otevřené chyby pro zdraví", () => {
    const r = roadmapa([...vse, poz("F", { roadmapa: "dalsi" })], zdroje);
    expect(r.dalsi.map((p) => p.id)).toEqual(["F"]);
    expect(r.hotovo.map((p) => p.id)).toEqual(["E"]);
    const ch = otevreneChybyPoServisech([poz("X", { typ: "chyba", nazev: "Pád tisku" }), poz("Y", { typ: "chyba", stav: "hotovo" })], [zdroj("1", "X", { serviceId: "s1", prijato: "2026-11-02" }), zdroj("2", "Y", { serviceId: "s1" })]);
    expect(ch.get("s1")).toEqual([{ nazev: "Pád tisku", prijato: "2026-11-02" }]);
  });
  it("kontrola formuláře a GitHub odkazu", () => {
    expect(zkontrolujPozadavek({ nazev: " ", githubUrl: null })).toMatch(/název/);
    expect(zkontrolujPozadavek({ nazev: "x", githubUrl: "https://example.com/x" })).toMatch(/GitHub/);
    expect(zkontrolujPozadavek({ nazev: "x", githubUrl: "https://github.com/org/repo/pull/12" })).toBeNull();
  });
});

describe("oznámení – kontrola konceptu", () => {
  const n = (z: Partial<NavrhOznameni> = {}): NavrhOznameni => ({ typ: "novinka", nazev: "Nově", text: "Text", odkaz: "", zobrazitOd: "2026-12-08T08:00", zobrazitDo: "2026-12-20T08:00", cil: "vsichni", cilServisy: [], cilModul: "", ...z });
  it("validace", () => {
    expect(zkontrolujOznameni(n())).toBeNull();
    expect(zkontrolujOznameni(n({ odkaz: "http://x.cz" }))).toMatch(/https/);
    expect(zkontrolujOznameni(n({ zobrazitDo: "2026-12-01T08:00" }))).toMatch(/po začátku/);
    expect(zkontrolujOznameni(n({ zobrazitDo: "2027-12-01T08:00" }))).toMatch(/180/);
    expect(zkontrolujOznameni(n({ cil: "vybrane" }))).toMatch(/servis/);
    expect(zkontrolujOznameni(n({ cil: "modul" }))).toMatch(/modul/);
  });
});

describe("měsíční report", () => {
  const v = (z: Partial<VstupReportu> = {}): VstupReportu => ({
    obdobi: { nazev: "listopad 2026", mesic: "2026-11", obsahujeDnes: false }, ted: TED, kc: (x) => `${Math.round(x)} Kč`,
    zakaznici: { obchodnich: 10, platicich: 7, zkusebnich: 3, noveZalozenych: 2 },
    mrr: { mesic: "2026-11", mrr: 7000, platicich: 7, nove: 990, rozsireni: 0, snizeni: 0, odchod: 500, cisty: 490, novychServisu: 1, ukoncenych: 1 },
    finance: { prijato: 8000, predplatne: 7500, provizePrijato: 500, nakladyZaplaceno: 3000, vysledekPenezni: 5000, predepsano: 7000, nakladyEvidovano: 3200, vysledekManazersky: 3800, pohledavky: { castka: 990, pocet: 1 }, provizeVypocteno: 600, provizeCeka: 100, neuplnost: [] },
    aktivita: { zalozene: 100, dokoncene: 90, aktivnichServisu: 8, predtim: { zalozene: 80, dokoncene: 90, aktivnichServisu: 8 } },
    adopce: [{ nazev: "SMS", servisu: 4, predtim: 3 }], chyby: { celkem: 12, servisu: 3, top: [{ kod: "TISK", pocet: 8, servisu: 2 }] },
    pozornost: [{ id: "s1", nazev: "Servis; s \"uvozovkami\"", duvod: "Platba po splatnosti" }], prilezitosti: [], crmPripojeno: false, ...z,
  });
  it("sekce ze stejných vstupů, předběžný výsledek a neúplná data označená", () => {
    const r = sestavReport(v({ mrr: { mesic: "2026-11", nedostupne: true }, aktivita: null }));
    expect(r.upozorneni.join(" ")).toMatch(/ne účetní ani daňový zisk/);
    const mrr = r.sekce.find((s) => s.id === "mrr")!;
    expect(mrr.polozky[0]).toMatchObject({ hodnota: "–", neuplne: true });
    expect(r.sekce.find((s) => s.id === "aktivita")!.polozky[0].neuplne).toBe(true);
    expect(r.sekce.find((s) => s.id === "prilezitosti")!.polozky.some((p) => p.neuplne)).toBe(true);
  });
  it("změna proti předchozímu měsíci a rozběhnutý měsíc", () => {
    const r = sestavReport(v({ obdobi: { nazev: "prosinec 2026", mesic: "2026-12", obsahujeDnes: true } }));
    expect(r.sekce.find((s) => s.id === "aktivita")!.polozky[0].pozn).toMatch(/\+25 %/);
    expect(r.upozorneni[0]).toMatch(/ještě běží/);
  });
  it("bez evidovaných nákladů se výsledek nepočítá", () => {
    const r = sestavReport(v({ finance: { ...v().finance!, vysledekPenezni: null, neuplnost: ["Chybí náklady za říjen."] } }));
    const f = r.sekce.find((s) => s.id === "finance")!;
    expect(f.polozky.find((p) => p.nazev.startsWith("Provozní výsledek (peněžní)"))).toMatchObject({ hodnota: "–", neuplne: true });
    expect(r.upozorneni).toContain("Chybí náklady za říjen.");
  });
  it("CSV s BOM a escapováním, Markdown s tabulkami", () => {
    const r = sestavReport(v());
    const csv = reportCsv(r);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"Servis; s ""uvozovkami"""');
    expect(csv.split("\r\n")[0]).toBe("﻿Sekce;Ukazatel;Hodnota;Poznámka;Neúplné");
    const md = reportMarkdown(r);
    expect(md).toMatch(/^# Měsíční report Jobi – listopad 2026/);
    expect(md).toContain("| Ukazatel | Hodnota | Poznámka |");
  });
});

describe("hranice měsíců", () => {
  it("konec nejvýš teď, pražská půlnoc", () => {
    const h = hraniceMesicu("2026-12", "2026-12", TED);
    expect(h.obsahujeDnes).toBe(true);
    expect(h.do).toEqual(TED);
    expect(h.od.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    const l = hraniceMesicu("2026-07", "2026-07", TED);
    expect(l.od.toISOString()).toBe("2026-06-30T22:00:00.000Z");
    expect(l.obsahujeDnes).toBe(false);
    expect(mesicTed(new Date(2026, 0, 15))).toBe("2026-01");
  });
});
