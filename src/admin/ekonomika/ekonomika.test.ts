import { describe, expect, it } from "vitest";
import type { Povinnost } from "../finance/model";
import {
  bodZvratu, csvNakladu, czk, hraniceObdobi, mesiceObdobi, mrrKMesici, nakladyPoMesicich, obdobiZParametru, odhadPrimych, pohybyMrr,
  predchoziObdobi, posunObdobi, posledniKurzy, prekroceniRozpoctu, prepocet, rozdelCenu, rozlozeni, scenar, sestavPrehled, sestavZiskovost, souhrnNakladu,
  souhrnProvizi, stavVyuctovani, vObdobiManazersky, vyhledPravidelnych, vyznamneZmeny, zkontrolujNaklad,
  type CenaSnimek, type Naklad, type Obdobi, type PolozkaProvize, type Pravidelny, type ProvizePrijem, type Sazba, type ServisEkonomiky, type Vyuctovani,
} from "./model";

const DNES = new Date("2026-12-07T12:00:00");
const M = (m: string): Obdobi => ({ druh: "mesic", od: m, do: m, nazev: m });

let n = 0;
const naklad = (z: Partial<Naklad>): Naklad => ({
  id: `n${++n}`, pravidelnyId: null, dodavatelId: null, kategorieId: "k1", nazev: "Náklad", popis: null, druh: "jednorazovy", stav: "uhrazeny",
  castka: 1000, mena: "CZK", castkaCzk: 1000, kurz: null, kurzZdroj: "czk", kurzDatum: null, dokladPrijat: null, uhrazeno: "2026-11-10",
  obdobiOd: "2026-11-01", obdobiDo: "2026-11-30", rozpocitat: false, serviceId: null, dphRezim: "bez_dph", dphSazba: null, poznamka: null,
  dokladCesta: null, opravaDuvod: null, createdAt: "2026-11-10T10:00:00Z", ...z,
});
const pov = (z: Partial<Povinnost>): Povinnost => ({
  klic: Math.random().toString(), serviceId: "s1", nazev: "S1", obdobi: "2026-11", ocekavano: 1490, uhrazeno: 1490, zbyva: 0, splatnost: "2026-11-15",
  zaplacenoAt: "2026-11-14", nahlasenoAt: null, stav: "zaplaceno", dniPo: null, zdroj: "evidence", faktura: null, duvod: "", ...z,
});
const BEZ = new Map<string, Pravidelny>();

describe("období", () => {
  it("měsíc, čtvrtletí, rok a vlastní z adresy", () => {
    expect(obdobiZParametru({}, DNES)).toMatchObject({ od: "2026-12", do: "2026-12" });
    expect(obdobiZParametru({ o: "ctvrtleti", k: "2026-11" }, DNES)).toMatchObject({ od: "2026-10", do: "2026-12", nazev: "4. čtvrtletí 2026" });
    expect(obdobiZParametru({ o: "rok", k: "2025-03" }, DNES)).toMatchObject({ od: "2025-01", do: "2025-12" });
    expect(obdobiZParametru({ o: "vlastni", od: "2026-09", do: "2026-05" }, DNES)).toMatchObject({ od: "2026-05", do: "2026-09" });
    expect(obdobiZParametru({ o: "vlastni", od: "2020-01", do: "2026-12" }, DNES).do).toBe("2022-12");
    expect(obdobiZParametru({ k: "2026-13" }, DNES).od).toBe("2026-12");
  });
  it("přechod přes rok, předchozí a posun", () => {
    expect(predchoziObdobi(obdobiZParametru({ o: "ctvrtleti", k: "2026-02" }, DNES))).toMatchObject({ od: "2025-10", do: "2025-12" });
    expect(posunObdobi(M("2026-12"), 1)).toMatchObject({ od: "2027-01" });
    expect(predchoziObdobi(obdobiZParametru({ o: "vlastni", od: "2026-01", do: "2026-03" }, DNES))).toMatchObject({ od: "2025-10", do: "2025-12" });
    expect(hraniceObdobi(M("2026-12"))).toEqual({ od: "2026-12-01", doEx: "2027-01-01" });
    expect(mesiceObdobi(obdobiZParametru({ o: "rok", k: "2026-01" }, DNES))).toHaveLength(12);
  });
});

describe("náklady: peněžní a manažerský pohled", () => {
  const licence = naklad({ nazev: "Roční licence", castka: 12000, castkaCzk: 12000, uhrazeno: "2026-03-05", obdobiOd: "2026-03-01", obdobiDo: "2027-02-28", rozpocitat: true });
  it("roční licence: celá v měsíci úhrady (cash), 1/12 měsíčně (manažersky)", () => {
    const s = souhrnNakladu([licence], BEZ, M("2026-03"), DNES);
    expect(s.zaplaceno).toBe(12000);
    expect(s.evidovano).toBe(1000);
    const listopad = souhrnNakladu([licence], BEZ, M("2026-11"), DNES);
    expect(listopad.zaplaceno).toBe(0);
    expect(listopad.evidovano).toBe(1000);
    const rok = souhrnNakladu([licence], BEZ, obdobiZParametru({ o: "rok", k: "2026-01" }, DNES), DNES);
    expect(rok.evidovano).toBe(10000); // březen–prosinec
    expect(rok.zaplaceno).toBe(12000);
  });
  it("bez rozpočítání celé do prvního měsíce", () => {
    expect([...rozlozeni({ ...licence, rozpocitat: false }, 12000)]).toEqual([["2026-03", 12000]]);
    expect(vObdobiManazersky({ ...licence, rozpocitat: false }, M("2026-04"))).toBe(0);
  });
  it("součet rozložení přes všechny měsíce = celá částka (žádné ztráty zaokrouhlením)", () => {
    const x = naklad({ castka: 1000, castkaCzk: 1000, obdobiOd: "2026-01-01", obdobiDo: "2026-03-31", rozpocitat: true });
    const r = [...rozlozeni(x, 1000).values()].reduce((a, b) => a + b, 0);
    expect(r).toBeCloseTo(1000, 9);
    const rok = souhrnNakladu([x], BEZ, obdobiZParametru({ o: "ctvrtleti", k: "2026-01" }, DNES), DNES);
    expect(rok.evidovano).toBeCloseTo(1000, 9);
  });
  it("očekávaný náklad není v evidovaných ani zaplacených, storno se nepočítá vůbec", () => {
    const s = souhrnNakladu([naklad({ stav: "ocekavany", uhrazeno: null, castkaCzk: null }), naklad({ stav: "storno" }), naklad({ stav: "k_uhrade", uhrazeno: null })], BEZ, M("2026-11"), DNES);
    expect(s.evidovano).toBe(1000);
    expect(s.zaplaceno).toBe(0);
    expect(s.ocekavano).toBe(1000);
    expect(s.kUhrade).toEqual({ castka: 1000, pocet: 1 });
    expect(s.neuplnost.join(" ")).toContain("čeká na potvrzení");
  });
  it("jedna transakce se v jednom pohledu započte jen jednou", () => {
    const x = naklad({});
    const s = souhrnNakladu([x], BEZ, obdobiZParametru({ o: "rok", k: "2026-01" }, DNES), DNES);
    expect(s.zaplaceno).toBe(1000);
    expect(s.evidovano).toBe(1000);
    expect([...s.poKategoriich.values()].reduce((a, b) => a + b, 0)).toBe(1000);
    expect(s.podleFixnosti.fixni + s.podleFixnosti.variabilni + s.podleFixnosti.jednorazovy).toBe(1000);
  });
  it("cizí měna bez přepočtu je neúplná, ne nula", () => {
    const usd = naklad({ mena: "USD", castka: 20, castkaCzk: null, kurzZdroj: null, stav: "k_uhrade", uhrazeno: null });
    expect(czk(usd)).toBeNull();
    const s = souhrnNakladu([usd], BEZ, M("2026-11"), DNES);
    expect(s.evidovano).toBe(0);
    expect(s.neprepoctenych).toBe(1);
    expect(s.neuplnost.join(" ")).toContain("přepočet");
  });
  it("prázdná evidence a měsíce bez nákladu jsou neúplné", () => {
    expect(souhrnNakladu([], BEZ, M("2026-11"), DNES).neuplnost[0]).toContain("prázdná");
    const s = souhrnNakladu([naklad({})], BEZ, obdobiZParametru({ o: "ctvrtleti", k: "2026-10" }, DNES), DNES);
    expect(s.mesiceBezNakladu).toEqual(["2026-10"]); // prosinec ještě neskončil
  });
  it("fixní / variabilní podle šablony", () => {
    const p = new Map<string, Pravidelny>([["p1", { id: "p1", druhCastky: "variabilni" } as Pravidelny], ["p2", { id: "p2", druhCastky: "pevna" } as Pravidelny]]);
    const s = souhrnNakladu([naklad({ druh: "pravidelny", pravidelnyId: "p1" }), naklad({ druh: "pravidelny", pravidelnyId: "p2" }), naklad({})], p, M("2026-11"), DNES);
    expect(s.podleFixnosti).toEqual({ fixni: 1000, variabilni: 1000, jednorazovy: 1000 });
  });
});

describe("měny", () => {
  it("výpis, ČNB a ruční kurz; historie nezávisí na dnešním kurzu", () => {
    expect(prepocet(20, "banka", { czkZVypisu: 468.4 })).toEqual({ castkaCzk: 468.4, kurz: 23.42 });
    expect(prepocet(100, "cnb", { kurz: 24.335 })).toEqual({ castkaCzk: 2433.5, kurz: 24.335 });
    expect(prepocet(9.99, "rucne", { kurz: 23.123 })).toEqual({ castkaCzk: 231, kurz: 23.123 });
    expect(prepocet(500, "czk", {})).toEqual({ castkaCzk: 500, kurz: null });
    // Uložená castka_czk má přednost – přepočet se neopakuje dnešním kurzem.
    expect(czk({ castkaCzk: 2433.5, castka: 100, mena: "EUR" })).toBe(2433.5);
  });
  it("kontrola formuláře", () => {
    const z = { nazev: "Twilio", kategorieId: "k", castka: 20, mena: "USD", stav: "uhrazeny" as const, uhrazeno: "2026-12-01", obdobiOd: "2026-12-01", obdobiDo: "2026-12-31", kurzZdroj: null, castkaCzk: null, kurz: null };
    expect(zkontrolujNaklad(z, DNES)).toContain("cizí měny");
    expect(zkontrolujNaklad({ ...z, kurzZdroj: "cnb", castkaCzk: 468, kurz: 23.4 }, DNES)).toBeNull();
    expect(zkontrolujNaklad({ ...z, mena: "CZK", uhrazeno: "2026-12-24" }, DNES)).toContain("budoucnosti");
    expect(zkontrolujNaklad({ ...z, obdobiDo: "2026-11-01" }, DNES)).toContain("Konec");
    expect(zkontrolujNaklad({ ...z, stav: "k_uhrade", mena: "EUR", kurzZdroj: "rucne", kurz: 0 }, DNES)).toContain("ruční kurz");
  });
});

describe("poslední kurz pro výhled", () => {
  it("bere nejnovější přepočet každé měny", () => {
    const k = posledniKurzy([naklad({ mena: "USD", castka: 10, castkaCzk: 230, kurzDatum: "2026-10-01" }), naklad({ mena: "USD", castka: 10, castkaCzk: 240, kurzDatum: "2026-11-01" }), naklad({ mena: "EUR", castka: 10, castkaCzk: null })]);
    expect(k.get("USD")).toBe(24);
    expect(k.has("EUR")).toBe(false);
  });
});

describe("pravidelné náklady", () => {
  const sablona: Pravidelny = { id: "p1", nazev: "Supabase", dodavatelId: null, kategorieId: "k1", perioda: "mesic", druhCastky: "pevna", castka: 625, mena: "CZK", dalsiPlatba: "2026-12-15", rozpocitat: false, serviceId: null, aktivni: true, dphRezim: "bez_dph", dphSazba: null, poznamka: null };
  it("výhled: existující položka se nezdvojí se šablonou, roční se objeví jednou", () => {
    const pol = naklad({ pravidelnyId: "p1", druh: "pravidelny", stav: "ocekavany", obdobiOd: "2026-12-01", obdobiDo: "2026-12-31", castka: 625, castkaCzk: null, uhrazeno: null });
    const rocni: Pravidelny = { ...sablona, id: "p2", nazev: "Apple Developer", perioda: "rok", castka: 99, mena: "USD", dalsiPlatba: "2027-02-01" };
    const v = vyhledPravidelnych([sablona, rocni], [pol], ["2026-12", "2027-01", "2027-02"]);
    expect(v[0].polozky).toHaveLength(1);
    expect(v[0].castka).toBe(625);
    expect(v[1].castka).toBe(625);
    expect(v[2].neznamych).toBe(1); // USD bez přepočtu
    expect(v[2].polozky.map((p) => p.nazev)).toContain("Apple Developer");
    // S posledním použitým kurzem se cizí měna odhadne (≈), neznámá zůstává jen variabilní bez částky.
    const k = vyhledPravidelnych([sablona, rocni], [pol], ["2027-02"], new Map([["USD", 23]]));
    expect(k[0].castka).toBe(625 + 99 * 23);
    expect(k[0].odhadem).toBe(99 * 23);
    expect(k[0].neznamych).toBe(0);
  });
  it("rozpočtový limit a významná změna", () => {
    const kat = [{ id: "k1", kod: "sms", nazev: "SMS", poradi: 1, rozpocet: 1500, aktivni: true }];
    expect(prekroceniRozpoctu(kat, [naklad({}), naklad({ stav: "ocekavany", castkaCzk: null, uhrazeno: null })], "2026-11")[0].skutecnost).toBe(2000);
    expect(prekroceniRozpoctu(kat, [naklad({})], "2026-11")).toEqual([]);
    const rada = nakladyPoMesicich([naklad({ obdobiOd: "2026-08-01" }), naklad({ obdobiOd: "2026-09-01" }), naklad({ obdobiOd: "2026-10-01" }), naklad({ castka: 3000, castkaCzk: 3000 })], ["2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(vyznamneZmeny(rada, kat)[0]).toMatchObject({ ted: 3000, obvykle: 1000, zmena: 2000 });
  });
});

describe("provize", () => {
  const v: Vyuctovani[] = [
    { id: 1, serviceId: "ext", oznaceni: "11/2026", soucetProvize: 1000, createdAt: "2026-11-30T10:00:00Z", vyplacenoAt: "2026-12-02T10:00:00Z" },
    { id: 2, serviceId: "int", oznaceni: "11/2026", soucetProvize: 5000, createdAt: "2026-11-30T10:00:00Z", vyplacenoAt: null },
  ];
  const p: ProvizePrijem[] = [
    { id: "a", vyuctovaniId: 1, prijato: "2026-12-03", castka: 400, zdroj: "ucet", fakturaId: null, zruseno: false, poznamka: null },
    { id: "b", vyuctovaniId: 1, prijato: "2026-12-04", castka: 300, zdroj: "faktura", fakturaId: "f", zruseno: false, poznamka: null },
    { id: "c", vyuctovaniId: 1, prijato: "2026-12-04", castka: 999, zdroj: "ucet", fakturaId: null, zruseno: true, poznamka: null },
  ];
  const pol: PolozkaProvize[] = [
    { serviceId: "ext", provize: 1000, vyuctovaniId: 1, vyrazeno: false, zapsanoAt: "2026-11-20T10:00:00Z" },
    { serviceId: "ext", provize: 50, vyuctovaniId: null, vyrazeno: false, zapsanoAt: "2026-12-01T10:00:00Z" },
    { serviceId: "ext", provize: 70, vyuctovaniId: null, vyrazeno: true, zapsanoAt: "2026-12-01T10:00:00Z" },
    { serviceId: "int", provize: 5000, vyuctovaniId: 2, vyrazeno: false, zapsanoAt: "2026-11-20T10:00:00Z" },
  ];
  const interni = new Set(["int"]);
  it("stavy vyúčtování: zrušený příjem se nepočítá", () => {
    expect(stavVyuctovani(v[0], p)).toEqual({ stav: "castecne", prijato: 700, zbyva: 300 });
    expect(stavVyuctovani(v[1], p).stav).toBe("ceka_na_zaplaceni");
  });
  it("vypočteno / nevyúčtováno / vyúčtováno / čeká / přijato, interní zvlášť", () => {
    const nov = souhrnProvizi(v, p, pol, interni, M("2026-11"));
    expect(nov.externi).toMatchObject({ vypocteno: 1000, vyuctovano: 1000, nevyuctovano: 50, cekaNaZaplaceni: 300, prijato: 0 });
    expect(nov.interni).toMatchObject({ vypocteno: 5000, vyuctovano: 5000, cekaNaZaplaceni: 5000 });
    const pro = souhrnProvizi(v, p, pol, interni, M("2026-12"));
    expect(pro.externi.prijato).toBe(400);
    expect(pro.externi.prijatoFakturou).toBe(300);
    expect(pro.externi.oznacenoVyplaceno).toBe(1000); // jen značka, ne příjem
  });
  it("přehled: provize přijatá fakturou ani značka „vyplaceno“ nejsou příjem; interní jen na přání", () => {
    const pr = souhrnProvizi(v, p, pol, interni, M("2026-12"));
    const zaklad = { prijatoPredplatne: 10000, povinnosti: [], jednorazove: [], provize: pr, naklady: souhrnNakladu([naklad({ uhrazeno: "2026-12-01", obdobiOd: "2026-12-01", obdobiDo: "2026-12-31" })], BEZ, M("2026-12"), DNES), o: M("2026-12"), dnes: DNES };
    const a = sestavPrehled({ ...zaklad, vcetneInternich: false });
    expect(a.penezni.prijmy).toBe(10400);
    expect(a.penezni.vysledek).toBe(9400);
    const listopad = souhrnProvizi(v, p, pol, interni, M("2026-11"));
    const b = sestavPrehled({ ...zaklad, provize: listopad, o: M("2026-11"), vcetneInternich: true });
    expect(b.manazersky.provize).toBe(6000);
    expect(sestavPrehled({ ...zaklad, provize: listopad, o: M("2026-11"), vcetneInternich: false }).manazersky.provize).toBe(1000);
  });
});

describe("přehled: přijato vs. předepsáno", () => {
  it("pohledávky jen splatné a otevřené; bez nákladů se výsledek nepočítá", () => {
    const pv = [pov({}), pov({ serviceId: "s2", uhrazeno: 0, zbyva: 1490, stav: "po_splatnosti", splatnost: "2026-11-15" }), pov({ serviceId: "s3", stav: "bez_povinnosti", ocekavano: null }), pov({ obdobi: "2026-12", uhrazeno: 0, zbyva: 1490, stav: "ceka_splatnost", splatnost: "2026-12-20" })];
    const pr = sestavPrehled({ prijatoPredplatne: 1490, povinnosti: pv, jednorazove: [{ serviceId: "s1", castka: 500, vystaveno: "2026-11-20", druh: "jednorazova" }], provize: souhrnProvizi([], [], [], new Set(), M("2026-11")), vcetneInternich: false, naklady: souhrnNakladu([], BEZ, M("2026-11"), DNES), o: obdobiZParametru({ o: "ctvrtleti", k: "2026-11" }, DNES), dnes: DNES });
    expect(pr.manazersky.predepsano).toBe(4470);
    expect(pr.manazersky.jednorazove).toBe(500);
    expect(pr.pohledavky).toEqual({ castka: 1490, pocet: 1 });
    expect(pr.penezni.vysledek).toBeNull();
    expect(pr.manazersky.marze).toBeNull();
  });
});

describe("ziskovost servisů", () => {
  const sazby: Sazba[] = [
    { klic: "sms_odchozi_segment", platnostOd: "2026-01-01", cena: 0.0832, mena: "USD", kurzCzk: 23.5, zdroj: null },
    { klic: "sms_odchozi_segment", platnostOd: "2026-12-01", cena: 0.09, mena: "USD", kurzCzk: 23.5, zdroj: null },
    { klic: "telefonni_cislo_mesic", platnostOd: "2026-01-01", cena: 100, mena: "CZK", kurzCzk: 1, zdroj: null },
  ];
  const sp = (sid: string, seg: number) => ({ serviceId: sid, smsOdchoziSegmenty: seg, smsOdchoziBezRezervace: 0, smsPrichoziZprav: 0, smsPrichoziSegmenty: 0, telefonnichCisel: 1, ulozisteBajtu: 0, zakazek: 10 });
  const servis = (id: string, z: Partial<ServisEkonomiky> = {}): ServisEkonomiky => ({ serviceId: id, nazev: id, interni: false, slozeni: { tarif: 1490, moduly: 490, individualni: 0 }, cenaMesicne: 1980, smsKvotaMesicne: 300, slozeniOdhadem: false, ...z });
  it("sazba podle data platnosti, chybějící sazba je hlášená", () => {
    const o = odhadPrimych(sp("a", 1000), sazby, M("2026-11"));
    expect(o.sms).toBeCloseTo(1000 * 0.0832 * 23.5, 6);
    expect(o.cisla).toBe(100);
    expect(odhadPrimych({ ...sp("a", 0), smsPrichoziSegmenty: 5 }, sazby, M("2026-11")).chybiSazby).toEqual(["sms_prichozi_segment"]);
  });
  it("tarif a moduly, přímé doložené + odhad, sdílené bez dvojího započtení, ztrátový servis", () => {
    const r = sestavZiskovost({
      servisy: [servis("a"), servis("b", { smsKvotaMesicne: 300 }), servis("int", { interni: true })],
      povinnosti: [pov({ serviceId: "a", ocekavano: 1980, uhrazeno: 1980 }), pov({ serviceId: "b", ocekavano: 1980, uhrazeno: 0, zbyva: 1980, stav: "po_splatnosti" }), pov({ serviceId: "int", stav: "bez_povinnosti", ocekavano: null })],
      jednorazove: [], vyuctovani: [],
      naklady: [naklad({ serviceId: "b", castka: 1500, castkaCzk: 1500 }), naklad({ castka: 20000, castkaCzk: 20000 }), naklad({ castka: 999, castkaCzk: null, stav: "ocekavany", uhrazeno: null })],
      spotreba: [sp("a", 100), sp("b", 3000)], sazby, o: M("2026-11"),
    });
    const [a, b, int] = r.radky;
    expect(a.tarif).toBeCloseTo(1490, 6);
    expect(a.moduly).toBeCloseTo(490, 6);
    expect(a.prijato).toBe(1980);
    expect(b.prijato).toBe(0);
    expect(b.primeDolozene).toBe(1500);
    expect(b.smsVyuziti).toBe(10);
    const odhady = a.primeOdhad.celkem + b.primeOdhad.celkem + int.primeOdhad.celkem;
    expect(r.sdileny.odhadyCelkem).toBeCloseTo(odhady, 6);
    expect(r.sdileny.alokovano).toBeCloseTo(20000 - odhady, 6);
    expect(r.sdileny.odhadyNadSdilenymi).toBe(false);
    expect(a.sdilene + b.sdilene + int.sdilene).toBeCloseTo(r.sdileny.alokovano, 6); // přesně rozdělený fond
    expect(int.sdilene).toBe(0);
    expect(b.vysledek).toBeLessThan(0);
    expect(b.marze).toBeLessThan(0);
  });
  it("individuální cena se ukáže jako úprava, ne jako tarif", () => {
    expect(rozdelCenu(990, { polozky: [{ kod: "business", cena: 1490 }], mesicne: 1490 }, "business")).toEqual({ tarif: 1490, moduly: 0, individualni: -500 });
    expect(rozdelCenu(990, { polozky: [], mesicne: 0 }, null)).toEqual({ tarif: 0, moduly: 0, individualni: 990 });
  });
  it("bez platících servisů je sdílený fond nepřiřazený", () => {
    const r = sestavZiskovost({ servisy: [], povinnosti: [], jednorazove: [], vyuctovani: [], naklady: [naklad({})], spotreba: [], sazby: [], o: M("2026-11") });
    expect(r.sdileny.nepriirazeno).toBe(1000);
  });
  it("odhady vyšší než sdílené náklady: fond 0 a varování (nic se nezapočte dvakrát)", () => {
    const r = sestavZiskovost({ servisy: [servis("a")], povinnosti: [pov({ serviceId: "a" })], jednorazove: [], vyuctovani: [], naklady: [naklad({ castka: 100, castkaCzk: 100 })], spotreba: [sp("a", 5000)], sazby, o: M("2026-11") });
    expect(r.sdileny.alokovano).toBe(0);
    expect(r.sdileny.odhadyNadSdilenymi).toBe(true);
  });
});

describe("SaaS: historie cen a pohyby MRR", () => {
  const s = (sid: string, od: string, cena: number, z: Partial<CenaSnimek> = {}): CenaSnimek => ({ serviceId: sid, platneOd: od, zdroj: "zmena", cenaMesicne: cena, aktivni: true, rezim: "standard", zrusenoK: null, ...z });
  const snimky = [
    s("a", "2026-09-15T00:00:00Z", 590, { zdroj: "zavedeni" }), s("b", "2026-09-15T00:00:00Z", 1490, { zdroj: "zavedeni" }), s("int", "2026-09-15T00:00:00Z", 2490, { zdroj: "zavedeni", rezim: "interni" }),
    s("a", "2026-10-20T00:00:00Z", 1490), // upgrade Starter → Business uprostřed měsíce
    s("c", "2026-11-03T00:00:00Z", 2490, { zdroj: "novy" }),
    s("b", "2026-11-10T00:00:00Z", 1490, { zrusenoK: "2026-11-30" }),
    s("a", "2026-12-02T00:00:00Z", 990),
  ];
  it("před začátkem historie MRR nevíme (ne dnešní cena)", () => {
    expect(mrrKMesici(snimky, "2026-08")).toBeNull();
    expect([...mrrKMesici(snimky, "2026-09")!.values()].reduce((x, y) => x + y, 0)).toBe(2080);
  });
  it("nové, rozšíření, snížení, odchod a čistý pohyb", () => {
    const p = pohybyMrr(snimky, ["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(p[0]).toEqual({ mesic: "2026-09", nedostupne: true });
    expect(p[1]).toMatchObject({ mrr: 2980, rozsireni: 900, cisty: 900, platicich: 2 });
    expect(p[2]).toMatchObject({ mrr: 3980, nove: 2490, novychServisu: 1, odchod: 1490, ukoncenych: 1, cisty: 1000 });
    expect(p[3]).toMatchObject({ mrr: 3480, snizeni: 500, cisty: -500 });
  });
  it("bod zvratu a scénář", () => {
    expect(bodZvratu({ fixniMesicne: 10000, arpa: 1500, variabilniNaServis: 250 })).toEqual({ prispevekNaServis: 1250, servisu: 8 });
    expect(bodZvratu({ fixniMesicne: 10000, arpa: 200, variabilniNaServis: 250 }).servisu).toBeNull();
    expect(scenar({ servisu: 20, prumernaCena: 1500, variabilniNaServis: 250, fixniMesicne: 10000 })).toEqual({ mrr: 30000, naklady: 15000, vysledek: 15000, marze: 0.5, arr: 360000 });
    expect(scenar({ servisu: 0, prumernaCena: 1500, variabilniNaServis: 250, fixniMesicne: 10000 }).marze).toBeNull();
  });
});

describe("export", () => {
  it("CSV se středníkem, BOM a escapováním", () => {
    const csv = csvNakladu([naklad({ nazev: 'Licence; "Pro"', castka: 12.5 })], new Map([["k1", "Software"]]), new Map(), new Map());
    expect(csv.startsWith("﻿Název;")).toBe(true);
    expect(csv).toContain('"Licence; ""Pro""";;Software;Uhrazený');
    expect(csv).toContain(";12,5;CZK;");
  });
});

describe("popis složení příjmu", () => {
  it("bez známého tarifu se nerozděluje na úpravu ceny", async () => {
    const { popisSlozeni } = await import("./model");
    const k = (n: number) => `${n}`;
    expect(popisSlozeni({ tarif: 0, moduly: 0, individualni: 990 }, k)).toBe("předplatné bez rozpisu tarifu");
    expect(popisSlozeni({ tarif: 990, moduly: 0, individualni: 0 }, k)).toBe("tarif 990 · moduly 0");
    expect(popisSlozeni({ tarif: 990, moduly: 494, individualni: -200 }, k)).toBe("tarif 990 · moduly 494 · úprava -200");
  });
});
