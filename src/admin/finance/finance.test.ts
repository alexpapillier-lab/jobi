import { describe, expect, it } from "vitest";
import { moralka, odpovidaPohledu, prijatoVObdobi, sestavPovinnosti, souhrnPovinnosti, stariPohledavek, type NastaveniPlatby, type Vstup } from "./model";

const DNES = new Date(2026, 11, 7, 12); // 7. 12. 2026
const n = (z: Partial<NastaveniPlatby> & { serviceId: string }): NastaveniPlatby => ({
  nazev: z.serviceId, aktivniServis: true, cenaMesicne: 400, denPlatby: 1, aktivni: true, rezim: "standard", objednanoAt: "2026-09-01T00:00:00Z", zrusenoK: null, ...z,
});
const vstup = (z: Partial<Vstup>): Vstup => ({ nastaveni: [], platby: [], nahlaseni: [], faktury: [], prijate: [], kredity: {}, ...z });
const jedna = (v: Vstup, m = "2026-12") => sestavPovinnosti(v, [m], DNES)[0];

describe("povinnost za měsíc", () => {
  it("běžná zapsaná platba", () => {
    const p = jedna(vstup({ nastaveni: [n({ serviceId: "a" })], platby: [{ serviceId: "a", obdobi: "2026-12", castka: 400, zaplacenoAt: "2026-12-01T09:00:00Z", poznamka: null }] }));
    expect(p).toMatchObject({ stav: "zaplaceno", ocekavano: 400, uhrazeno: 400, zbyva: 0, zdroj: "evidence" });
  });
  it("nahlášení servisem je k ověření, ne příjem", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a" })], nahlaseni: [{ serviceId: "a", obdobi: "2026-12", nahlasenoAt: "2026-12-02T10:00:00Z" }] });
    const p = jedna(v);
    expect(p.stav).toBe("k_overeni");
    expect(p.uhrazeno).toBe(0);
    expect(prijatoVObdobi(v, new Date(2026, 11, 1), new Date(2027, 0, 1)).celkem).toBe(0);
  });
  it("po splatnosti až po 3 dnech tolerance", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 1 })] })).stav).toBe("po_splatnosti"); // 6 dní
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 5 })] })).stav).toBe("ceka_splatnost"); // 2 dny – tolerance
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 20 })] })).stav).toBe("ceka_splatnost");
  });
  it("špatná (nižší) částka = částečně, zbývá rozdíl", () => {
    const p = jedna(vstup({ nastaveni: [n({ serviceId: "a" })], platby: [{ serviceId: "a", obdobi: "2026-12", castka: 300, zaplacenoAt: "2026-12-01T09:00:00Z", poznamka: null }] }));
    expect(p).toMatchObject({ stav: "castecne", zbyva: 100 });
  });
  it("platba v jiném měsíci: povinnost listopadu, peníze v prosinci", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a" })], platby: [{ serviceId: "a", obdobi: "2026-11", castka: 400, zaplacenoAt: "2026-12-03T09:00:00Z", poznamka: null }] });
    expect(jedna(v, "2026-11").stav).toBe("zaplaceno");
    expect(prijatoVObdobi(v, new Date(2026, 10, 1), new Date(2026, 11, 1)).celkem).toBe(0);
    expect(prijatoVObdobi(v, new Date(2026, 11, 1), new Date(2027, 0, 1)).celkem).toBe(400);
  });
  it("interní a testovací servis nemá povinnost ani v KPI", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "i", rezim: "interni" }), n({ serviceId: "t", rezim: "testovaci" })] });
    const p = sestavPovinnosti(v, ["2026-12"], DNES);
    expect(p.map((x) => x.stav)).toEqual(["bez_povinnosti", "bez_povinnosti"]);
    expect(souhrnPovinnosti(p, DNES).ocekavano).toBe(0);
  });
  it("zkušební / neplatící servis bez povinnosti", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", aktivni: false, cenaMesicne: 0 })] })).stav).toBe("bez_povinnosti");
  });
  it("před začátkem placení bez povinnosti, bez známého začátku nedostupné", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a" })] }), "2026-06").stav).toBe("bez_povinnosti");
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", objednanoAt: null })] }), "2026-06").stav).toBe("nedostupne");
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", objednanoAt: null })] }), "2026-12").stav).toBe("po_splatnosti");
  });
  it("zrušené předplatné od měsíce zrušení bez povinnosti", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a", zrusenoK: "2026-12-01" })] })).stav).toBe("bez_povinnosti");
  });
});

describe("faktury a duplicity", () => {
  const f = { id: "f1", cislo: "2026001", serviceId: "a", druh: "predplatne", obdobi: "2026-12", mesicu: 1, castka: 990, uhrazeno: 990, splatnost: "2026-12-14", stav: "zaplacena", zaplaceno: "2026-12-05" };
  it("uhrazená faktura + zrcadlový řádek v platbách = jeden příjem", () => {
    const v = vstup({
      nastaveni: [n({ serviceId: "a" })], faktury: [f],
      platby: [{ serviceId: "a", obdobi: "2026-12", castka: 990, zaplacenoAt: "2026-12-05T10:00:00Z", poznamka: "Faktura 2026001" }],
      prijate: [{ id: "p1", serviceId: "a", prijato: "2026-12-05", castka: 990, stav: "sparovana", zdroj: "rucne" }],
    });
    const p = jedna(v);
    expect(p).toMatchObject({ stav: "zaplaceno", zdroj: "faktura", ocekavano: 990, uhrazeno: 990 });
    expect(prijatoVObdobi(v, new Date(2026, 11, 1), new Date(2027, 0, 1)).celkem).toBe(990);
  });
  it("částečná úhrada faktury a přeplatek do kreditu", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a" })], faktury: [{ ...f, uhrazeno: 500, stav: "odeslana", zaplaceno: null }] }))).toMatchObject({ stav: "castecne", zbyva: 490 });
    const v = vstup({ nastaveni: [n({ serviceId: "a" })], faktury: [f], prijate: [{ id: "p1", serviceId: "a", prijato: "2026-12-05", castka: 1200, stav: "sparovana", zdroj: "rucne" }], kredity: { a: 210 } });
    expect(jedna(v).uhrazeno).toBe(990);
    expect(prijatoVObdobi(v, new Date(2026, 11, 1), new Date(2027, 0, 1)).celkem).toBe(1200);
    expect(odpovidaPohledu(jedna(v), "kredity", DNES, v.kredity)).toBe(true);
  });
  it("použití kreditu a zrušená platba nejsou příjem", () => {
    const v = vstup({ prijate: [{ id: "k", serviceId: "a", prijato: "2026-12-05", castka: 100, stav: "sparovana", zdroj: "kredit" }, { id: "z", serviceId: "a", prijato: "2026-12-05", castka: 50, stav: "zrusena", zdroj: "rucne" }] });
    expect(prijatoVObdobi(v, new Date(2026, 11, 1), new Date(2027, 0, 1)).celkem).toBe(0);
  });
  it("roční faktura kryje 12 měsíců, povinnost jen v prvním", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a" })], faktury: [{ ...f, obdobi: "2026-10", mesicu: 12, castka: 9900, uhrazeno: 0, stav: "odeslana", zaplaceno: null, splatnost: "2026-10-14" }] });
    const p = sestavPovinnosti(v, ["2026-10", "2026-11", "2026-12"], DNES);
    expect(p.map((x) => x.stav)).toEqual(["po_splatnosti", "bez_povinnosti", "bez_povinnosti"]);
    expect(souhrnPovinnosti(p, DNES)).toMatchObject({ ocekavano: 9900, poSplatnosti: { castka: 9900, pocet: 1 } });
  });
  it("stornovaná faktura se ignoruje, platí evidence", () => {
    expect(jedna(vstup({ nastaveni: [n({ serviceId: "a" })], faktury: [{ ...f, stav: "stornovana" }] })).zdroj).toBe("evidence");
  });
});

describe("pohledávky", () => {
  it("koše stáří a souhrn", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 1 }), n({ serviceId: "b", denPlatby: 20 })] });
    const p = sestavPovinnosti(v, ["2026-10", "2026-11", "2026-12"], DNES);
    const k = stariPohledavek(p, DNES);
    expect(k.nad_30.pocet).toBe(3); // a+b říjen (67 a 48 dní), a listopad (36 dní)
    expect(k["8_30"].pocet).toBe(1); // b listopad 20. 11. = 17 dní
    expect(k["1_7"].pocet).toBe(1); // a prosinec
    expect(k.do_splatnosti.pocet).toBe(1); // b prosinec
    const s = souhrnPovinnosti(p, DNES);
    expect(s.ocekavano).toBe(2400);
    expect(s.miraInkasa).toBe(0);
  });
  it("míra inkasa počítá i platbu předem, budoucí nezaplacené ne", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 20 }), n({ serviceId: "b", denPlatby: 20 })], platby: [{ serviceId: "a", obdobi: "2026-12", castka: 400, zaplacenoAt: "2026-12-02T10:00:00Z", poznamka: null }] });
    expect(souhrnPovinnosti(sestavPovinnosti(v, ["2026-12"], DNES), DNES).miraInkasa).toBe(1);
  });
  it("morálka: včas / pozdě, ruční evidence podle data zápisu", () => {
    const v = vstup({ nastaveni: [n({ serviceId: "a", denPlatby: 1 })], platby: [
      { serviceId: "a", obdobi: "2026-10", castka: 400, zaplacenoAt: "2026-10-02T10:00:00Z", poznamka: null },
      { serviceId: "a", obdobi: "2026-11", castka: 400, zaplacenoAt: "2026-11-20T10:00:00Z", poznamka: null },
    ] });
    expect(moralka(sestavPovinnosti(v, ["2026-10", "2026-11", "2026-12"], DNES))).toEqual({ vcas: 1, pozde: 1, otevrenePo: 1, podleZapisu: true });
  });
});

describe("částečné ruční platby (platby_casti)", () => {
  const cast = (id: string, castka: number, prijato: string, uzavreno = false) => ({ id, serviceId: "a", obdobi: "2026-11", castka, prijato, poznamka: null, uzavreno });
  it("otevřené části: měsíc je částečně, zbývá rozdíl, poslední datum", () => {
    const p = jedna(vstup({ nastaveni: [n({ serviceId: "a" })], casti: [cast("1", 150, "2026-11-03"), cast("2", 100, "2026-11-20")] }), "2026-11");
    expect(p).toMatchObject({ stav: "castecne", uhrazeno: 250, zbyva: 150, zaplacenoAt: "2026-11-20", evidence: null });
    expect(p.casti).toHaveLength(2);
  });
  it("uzavřené části neotevírají měsíc znovu – platí řádek platby", () => {
    const p = jedna(vstup({ nastaveni: [n({ serviceId: "a" })], platby: [{ serviceId: "a", obdobi: "2026-11", castka: 400, zaplacenoAt: "2026-11-20T11:00:00Z", poznamka: "Částečné platby (2)" }],
      casti: [cast("1", 150, "2026-10-30", true), cast("2", 250, "2026-11-20", true)] }), "2026-11");
    expect(p).toMatchObject({ stav: "zaplaceno", uhrazeno: 400, evidence: { castka: 400, poznamka: "Částečné platby (2)" } });
  });
  it("peníze z částí se počítají v den přijetí, ne celé k poslední části (žádné dvojí započtení)", () => {
    const v = vstup({ platby: [{ serviceId: "a", obdobi: "2026-11", castka: 400, zaplacenoAt: "2026-11-20T11:00:00Z", poznamka: "Částečné platby (2)" }],
      casti: [cast("1", 150, "2026-10-30", true), cast("2", 250, "2026-11-20", true)] });
    expect(prijatoVObdobi(v, new Date(2026, 9, 1), new Date(2026, 10, 1)).celkem).toBe(150);
    expect(prijatoVObdobi(v, new Date(2026, 10, 1), new Date(2026, 11, 1)).celkem).toBe(250);
    expect(prijatoVObdobi(v, new Date(2026, 9, 1), new Date(2026, 11, 1)).celkem).toBe(400);
    // Bez nasazené migrace (casti chybí) se řádek počítá celý jako dřív.
    expect(prijatoVObdobi({ ...v, casti: undefined }, new Date(2026, 10, 1), new Date(2026, 11, 1)).celkem).toBe(400);
  });
  it("zapsaná ruční platba nese údaj pro opravu, faktura ne", () => {
    const p = jedna(vstup({ nastaveni: [n({ serviceId: "a" })], platby: [{ serviceId: "a", obdobi: "2026-12", castka: 300, zaplacenoAt: "2026-12-01T09:00:00Z", poznamka: null }] }));
    expect(p.evidence).toEqual({ castka: 300, poznamka: null });
  });
});
