/**
 * Integrační průchod Owneru (bod 35, kroky 6–12) na straně klienta: stejný scénář jako
 * supabase/tests/owner_tok.sql – platba s opravou, částečná platba se zrušenou částí,
 * faktura bez úhrady, provize přijatá na účet i fakturou, náklad v cizí měně a potvrzený
 * pravidelný náklad. Ověřuje, že Ekonomika (celková i Ekonomika servisu = sestavZiskovost
 * za 3 měsíce) z těchto podkladů nic nezapočte dvakrát. Data mají tvar, jaký vrací
 * nactiEkonomiku / useFinance z tabulek, které ověřuje SQL test (krok 12).
 */
import { describe, expect, it } from "vitest";
import type { AdminData } from "../data";
import { prijatoVObdobi, sestavPovinnosti, type Vstup } from "../finance/model";
import { servisyEkonomiky, type EkonomikaData } from "./data";
import { mesiceObdobi, sestavZiskovost, souhrnNakladu, souhrnProvizi, type Naklad, type Obdobi, type Pravidelny } from "./model";
import { doDneska, prijatoExterni, rozpocitejViceMesicni, spocitejObdobi } from "./vypocet";

const DNES = new Date("2026-12-07T12:00:00");
const S = "70c00000-0000-4000-8000-000000000001";
const M = (m: string): Obdobi => ({ druh: "mesic", od: m, do: m, nazev: m });
const TRI: Obdobi = { druh: "vlastni", od: "2026-10", do: "2026-12", nazev: "3 měsíce" };

const admin = { servisy: [], naroky: [], platby: [{ serviceId: S, nazev: "Tok Mobil Servis", cenaMesicne: 990, aktivni: true }], chyby: [], sms: null, fakturace: [], zakazky: null, pobocek: {}, selhalo: {}, nacteno: DNES, nacitam: false } as unknown as AdminData;

// Kroky 4, 6, 7, 8: předplatné 990 Kč, říjen opraven na 900, listopad ze dvou částí (třetí zrušená se nenačte), faktura za prosinec.
const fin: Vstup = {
  nastaveni: [{ serviceId: S, nazev: "Tok Mobil Servis", aktivniServis: true, cenaMesicne: 990, denPlatby: 5, aktivni: true, rezim: "standard", objednanoAt: "2026-10-01T00:00:00Z", zrusenoK: null }],
  platby: [
    { serviceId: S, obdobi: "2026-10", castka: 900, zaplacenoAt: "2026-10-06T10:00:00Z", poznamka: null },
    { serviceId: S, obdobi: "2026-11", castka: 990, zaplacenoAt: "2026-11-20T10:00:00Z", poznamka: "Částečné platby (2)" },
  ],
  casti: [
    { id: "c1", serviceId: S, obdobi: "2026-11", castka: 500, prijato: "2026-11-05", poznamka: "První část", uzavreno: true },
    { id: "c3", serviceId: S, obdobi: "2026-11", castka: 490, prijato: "2026-11-20", poznamka: "Doplatek", uzavreno: true },
  ],
  nahlaseni: [],
  faktury: [{ id: "f1", cislo: "2026-0001", serviceId: S, druh: "predplatne", obdobi: "2026-12", mesicu: 1, castka: 990, uhrazeno: 0, splatnost: "2026-12-21", stav: "vystavena", zaplaceno: null }],
  prijate: [],
  kredity: {},
};

let id = 0;
const naklad = (z: Partial<Naklad>): Naklad => ({
  id: `n${++id}`, pravidelnyId: null, dodavatelId: "twilio", kategorieId: "sms", nazev: "Náklad", popis: null, druh: "jednorazovy", stav: "uhrazeny",
  castka: 1000, mena: "CZK", castkaCzk: 1000, kurz: null, kurzZdroj: "czk", kurzDatum: null, dokladPrijat: null, uhrazeno: "2026-11-10",
  obdobiOd: "2026-11-01", obdobiDo: "2026-11-30", rozpocitat: false, serviceId: null, dphRezim: "bez_dph", dphSazba: null, poznamka: null,
  dokladCesta: null, opravaDuvod: null, createdAt: "2026-11-10T10:00:00Z", ...z,
});
const pravidelny: Pravidelny = { id: "p1", nazev: "Tok číslo Twilio", dodavatelId: "twilio", kategorieId: "sms", perioda: "mesic", druhCastky: "pevna", castka: 2, mena: "USD", dalsiPlatba: "2026-12-03", rozpocitat: false, serviceId: S, aktivni: true, dphRezim: "bez_dph", dphSazba: null, poznamka: null };

// Krok 10: 40 EUR přepočtených kurzem ČNB, uhrazeno 1. 12. za listopad, přímý náklad servisu.
const eur = naklad({ nazev: "SMS Tok servis", castka: 40, mena: "EUR", castkaCzk: 1004, kurz: 25.1, kurzZdroj: "cnb", kurzDatum: "2026-11-30", uhrazeno: "2026-12-01", serviceId: S });
// Krok 11: očekávaná položka z šablony (bez Kč) → po potvrzení uhrazená z výpisu.
const ocekavany = naklad({ nazev: "Tok číslo Twilio", pravidelnyId: "p1", druh: "pravidelny", stav: "ocekavany", castka: 2, mena: "USD", castkaCzk: null, kurzZdroj: null, uhrazeno: null, serviceId: S });
const potvrzeny: Naklad = { ...ocekavany, stav: "uhrazeny", castkaCzk: 47.1, kurz: 23.55, kurzZdroj: "banka", uhrazeno: "2026-11-04" };
// Sdílený náklad (bez servisu), ať je evidence nákladů za listopad úplná.
const sdileny = naklad({ nazev: "Supabase", kategorieId: "databaze", castka: 5000, castkaCzk: 5000, uhrazeno: "2026-11-15" });

const ek = (naklady: Naklad[]): EkonomikaData => ({
  kategorie: [], dodavatele: [], pravidelne: [pravidelny], naklady, sazby: [],
  // Krok 9: vyúčtování 600 Kč (30. 11.), přijato 400 na účet, 999 zrušeno, 200 doloženo fakturou.
  vyuctovani: [{ id: 1, serviceId: S, oznaceni: "Tok 11/2026", soucetProvize: 600, createdAt: "2026-11-30T10:00:00Z", vyplacenoAt: null }],
  prijmyProvizi: [
    { id: "pp1", vyuctovaniId: 1, prijato: "2026-12-03", castka: 400, zdroj: "ucet", fakturaId: null, zruseno: false, poznamka: null },
    { id: "pp2", vyuctovaniId: 1, prijato: "2026-12-04", castka: 999, zdroj: "ucet", fakturaId: null, zruseno: true, poznamka: null },
    { id: "pp3", vyuctovaniId: 1, prijato: "2026-12-05", castka: 200, zdroj: "faktura", fakturaId: "f1", zruseno: false, poznamka: null },
  ],
  polozkyProvizi: [{ serviceId: S, provize: 600, vyuctovaniId: 1, vyrazeno: false, zapsanoAt: "2026-11-20T10:00:00Z" }],
  ceny: [
    { serviceId: S, platneOd: "2026-10-01T00:00:00Z", zdroj: "novy", cenaMesicne: 789, aktivni: true, rezim: null, zrusenoK: null },
    { serviceId: S, platneOd: "2026-10-01T00:05:00Z", zdroj: "zmena", cenaMesicne: 990, aktivni: true, rezim: null, zrusenoK: null },
  ],
  slozeni: [{ serviceId: S, cenaMesicne: 990, tarif: "starter", rocne: false, pobocky: 0, sms: 0, doplnky: ["web"], zdarma: [], rezim: null, aktivni: true }],
  jednorazove: [],
  nenasazeno: [],
});
const PO = ek([eur, potvrzeny, sdileny]);
const BEZ = new Map<string, Pravidelny>([["p1", pravidelny]]);

describe("tok Owneru: platby (kroky 6–8)", () => {
  const pov = sestavPovinnosti(fin, ["2026-10", "2026-11", "2026-12"], DNES);
  it("opravená platba = částečně (zbývá 90), listopad z částí zaplacený, prosinec podle faktury", () => {
    expect(pov.map((p) => [p.obdobi, p.stav, p.uhrazeno, p.zbyva])).toEqual([
      ["2026-10", "castecne", 900, 90],
      ["2026-11", "zaplaceno", 990, 0],
      ["2026-12", "ceka_splatnost", 0, 990],
    ]);
    expect(pov[2].faktura?.id).toBe("f1");
  });
  it("peníze z částí se počítají po částech a jen jednou (ne řádek platby navíc)", () => {
    expect(prijatoVObdobi(fin, new Date("2026-11-01T00:00:00"), new Date("2026-11-10T00:00:00")).celkem).toBe(500);
    expect(prijatoVObdobi(fin, new Date("2026-10-01T00:00:00"), new Date("2027-01-01T00:00:00")).celkem).toBe(1890);
  });
  it("nezaplacená faktura není příjem", () => {
    expect(prijatoExterni(fin, new Set(), M("2026-12"))).toBe(0);
  });
});

describe("tok Owneru: náklady (kroky 10–11)", () => {
  it("očekávaný náklad v cizí měně bez Kč: ani evidovaný, ani zaplacený, ani nula – hlášený jako neúplný", () => {
    const s = souhrnNakladu([eur, ocekavany, sdileny], BEZ, M("2026-11"), DNES);
    expect(s.evidovano).toBe(6004);
    expect(s.zaplaceno).toBe(5000);
    expect(s.ocekavanychBezCastky).toBe(1);
    expect(s.neuplnost.join(" ")).toMatch(/čeká na potvrzení/);
  });
  it("po potvrzení se náklad započte jednou: manažersky v listopadu, peněžně v den úhrady", () => {
    const s = souhrnNakladu([eur, potvrzeny, sdileny], BEZ, M("2026-11"), DNES);
    expect(s.evidovano).toBeCloseTo(6051.1, 6);
    expect(s.zaplaceno).toBeCloseTo(5047.1, 6);
    expect(s.ocekavanychBezCastky).toBe(0);
    expect(s.servisum).toBeCloseTo(1051.1, 6);
    // EUR náklad: zaplacený v prosinci (peněžně), patří do listopadu (manažersky).
    const pro = souhrnNakladu([eur, potvrzeny, sdileny], BEZ, M("2026-12"), DNES);
    expect(pro.zaplaceno).toBe(1004);
    expect(pro.evidovano).toBe(0);
  });
});

describe("tok Owneru: provize (krok 9)", () => {
  it("vyúčtováno v listopadu, přijato v prosinci jen 400 (zrušený a fakturou doložený příjem ne)", () => {
    const lis = souhrnProvizi(PO.vyuctovani, PO.prijmyProvizi, PO.polozkyProvizi, new Set(), M("2026-11"));
    expect(lis.externi).toMatchObject({ vypocteno: 600, vyuctovano: 600, prijato: 0, cekaNaZaplaceni: 0 });
    const pro = souhrnProvizi(PO.vyuctovani, PO.prijmyProvizi, PO.polozkyProvizi, new Set(), M("2026-12"));
    expect(pro.externi).toMatchObject({ prijato: 400, prijatoFakturou: 200, vyuctovano: 0 });
  });
});

describe("tok Owneru: Ekonomika (krok 12)", () => {
  it("listopad: peněžně 990 z částí, manažersky předpis 990 + vyúčtovaná provize 600", () => {
    const v = spocitejObdobi(fin, PO, admin, M("2026-11"), M("2026-10"), DNES, false);
    expect(v.prehled.penezni).toMatchObject({ prijmy: 990, predplatne: 990, provize: 0 });
    expect(v.prehled.penezni.naklady).toBeCloseTo(5047.1, 6);
    expect(v.prehled.manazersky).toMatchObject({ predepsano: 990, jednorazove: 0, provize: 600, prijmy: 1590 });
    expect(v.prehled.manazersky.naklady).toBeCloseTo(6051.1, 6);
    expect(v.prehled.manazersky.vysledek).toBeCloseTo(1590 - 6051.1, 6);
  });
  it("prosinec: peněžně jen provize 400 (faktura nezaplacená, provize fakturou se nepočítá), náklad EUR 1004", () => {
    const v = spocitejObdobi(fin, PO, admin, M("2026-12"), M("2026-11"), DNES, false);
    expect(v.prehled.penezni).toMatchObject({ prijmy: 400, predplatne: 0, provize: 400, naklady: 1004 });
    expect(v.prehled.manazersky.predepsano).toBe(990);
    expect(v.prehled.pohledavky.pocet).toBe(0); // faktura ještě není splatná
  });
  it("Ekonomika servisu za 3 měsíce: příjmy = předpis + provize, přímé náklady doložené jednou, nic dvakrát", () => {
    const oMan = doDneska(TRI, DNES);
    const mesice = mesiceObdobi(oMan);
    const pov = rozpocitejViceMesicni(sestavPovinnosti(fin, mesice, DNES), fin.faktury, mesice);
    const z = sestavZiskovost({ servisy: servisyEkonomiky(admin, PO, oMan), povinnosti: pov, jednorazove: PO.jednorazove, vyuctovani: PO.vyuctovani, naklady: PO.naklady, spotreba: [], sazby: [], o: oMan });
    const r = z.radky.find((x) => x.serviceId === S)!;
    expect(r.prijmy).toBe(990 * 3 + 600);
    expect(r.provize).toBe(600);
    expect(r.prijato).toBe(900 + 990); // ne 900 + 990 + části
    expect(r.tarif + r.moduly + r.individualni).toBeCloseTo(990 * 3, 6);
    expect(r.moduly).toBeGreaterThan(0); // doplněk Web
    expect(r.primeDolozene).toBeCloseTo(1051.1, 6);
    expect(r.primeOdhad.celkem).toBe(0);
    expect(r.sdilene).toBeCloseTo(5000, 6); // jediný platící servis nese celý sdílený fond
    expect(r.vysledek).toBeCloseTo(3570 - 1051.1 - 5000, 6);
  });
  it("očekávaný (nepotvrzený) náklad do přímých nákladů servisu nepatří", () => {
    const oMan = doDneska(TRI, DNES);
    const e = ek([eur, ocekavany]);
    const z = sestavZiskovost({ servisy: servisyEkonomiky(admin, e, oMan), povinnosti: [], jednorazove: [], vyuctovani: [], naklady: e.naklady, spotreba: [], sazby: [], o: oMan });
    expect(z.radky[0].primeDolozene).toBe(1004);
  });
});
