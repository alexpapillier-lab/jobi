import { describe, expect, it } from "vitest";
import { FUNKCE_PODLE_ID, PRAZDNA_FAKTA, odpovidaFiltru, tvar, vyhodnot } from "./funkce";
import { aktivnichDni, denPraha, denniRada, dnyZpet, naDny, obdobiAPredtim, poTydnech } from "./rady";
import { celkovyStav, poklesProtiObvyklemu, signalyDetailu, signalySeznamu } from "./signaly";
import type { AnalytikaServisu } from "./zdroj";
import { chybiVNastaveni, fazeCyklu, krokyCyklu } from "./cyklus";
import type { SouhrnServisu } from "../prehled";

const TED = new Date("2026-12-07T12:00:00Z");

describe("časové řady", () => {
  it("den se počítá v pražském čase", () => {
    expect(denPraha("2026-12-06T23:30:00Z")).toBe("2026-12-07");
    expect(denPraha("2026-07-06T22:30:00Z")).toBe("2026-07-07");
  });
  it("dny zpět projdou přechodem na zimní čas bez díry", () => {
    const dny = dnyZpet(new Date("2026-10-27T12:00:00Z"), 4);
    expect(dny).toEqual(["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
  });
  it("denní řada, týdny, období a aktivní dny", () => {
    const r = denniRada(["2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z", "2026-12-01T09:00:00Z", "2025-01-01T00:00:00Z"], TED, 14);
    expect(r.hodnoty.reduce((a, b) => a + b, 0)).toBe(3);
    expect(r.hodnoty[13]).toBe(2);
    expect(poTydnech(r.hodnoty)).toEqual([0, 3]);
    expect(obdobiAPredtim(r.hodnoty, 7)).toEqual({ ted: 3, predtim: 0 });
    expect(obdobiAPredtim(r.hodnoty, 10).predtim).toBeNull();
    expect(aktivnichDni(r.hodnoty)).toBe(2);
  });
});

describe("využití funkcí", () => {
  const sms = FUNKCE_PODLE_ID.sms;
  const sklad = FUNKCE_PODLE_ID.sklad;
  it("doložené použití vyhrává nad vším", () => {
    expect(vyhodnot(sms, { ...PRAZDNA_FAKTA, naroky: new Set() }, { pocet: 3, posledni: null }).stav).toBe("pouziva");
  });
  it("bez nároku, nezapnuto, bez použití", () => {
    expect(vyhodnot(sms, { ...PRAZDNA_FAKTA, naroky: new Set() }, { pocet: 0, posledni: null }).stav).toBe("bez_naroku");
    expect(vyhodnot(sms, { ...PRAZDNA_FAKTA, naroky: new Set(["sms"]), smsCislo: false }, { pocet: 0, posledni: null }).stav).toBe("vypnuto");
    expect(vyhodnot(sms, { ...PRAZDNA_FAKTA, naroky: new Set(["sms"]), smsCislo: true, smsAutomaci: 0 }, { pocet: 0, posledni: null }).stav).toBe("bez_pouziti");
  });
  it("chybějící data nejsou nepoužívání", () => {
    expect(vyhodnot(sms, PRAZDNA_FAKTA, { chyba: "x" }).stav).toBe("nevime");
    expect(vyhodnot(sklad, PRAZDNA_FAKTA, null).stav).toBe("nevime");
  });
  it("nedokončené nastavení", () => {
    const r = vyhodnot(sklad, { ...PRAZDNA_FAKTA, produktu: 0 }, { pocet: 0, posledni: null });
    expect(r.stav).toBe("nenastaveno");
    expect(odpovidaFiltru(r, "nenastaveno")).toBe(true);
    expect(odpovidaFiltru(r, "zadne")).toBe(true);
  });
  it("tvary jednotek", () => {
    expect(tvar(1, sms.mira.jednotka)).toBe("odeslaná SMS");
    expect(tvar(3, sms.mira.jednotka)).toBe("odeslané SMS");
    expect(tvar(0, sms.mira.jednotka)).toBe("odeslaných SMS");
  });
});

const souhrn = (z: Partial<SouhrnServisu>): SouhrnServisu => ({
  id: "s1", nazev: "Servis", obchod: "platici", obchodni: true, tarif: null, cenaMesicne: 990, zkusebniDo: null, platba: "zaplaceno", platbaOverit: false, dniPoSplatnosti: 0,
  zakazky30: 10, zakazkyPred30: 10, posledniZakazka: null, aktivita: "aktivni", clenu: 2, modulu: 0, chyb24h: 0, chybiFakturacni: [], ...z,
} as SouhrnServisu);

describe("signály zdraví", () => {
  it("zdravý servis nemá signál", () => {
    expect(signalySeznamu(souhrn({}), TED)).toEqual([]);
    expect(celkovyStav([]).vaha).toBe("ok");
  });
  it("interní servis se nehodnotí", () => {
    expect(signalySeznamu(souhrn({ obchodni: false, platba: "po_splatnosti", dniPoSplatnosti: 9 }), TED)).toEqual([]);
  });
  it("po splatnosti je problém s důvodem", () => {
    const s = signalySeznamu(souhrn({ platba: "po_splatnosti", dniPoSplatnosti: 9 }), TED);
    expect(s[0].vaha).toBe("problem");
    expect(s[0].duvod).toContain("9 dní");
    expect(celkovyStav(s).text).toBe("Vyžaduje pozornost");
  });
  it("pokles se měří proti vlastní historii, malý servis bez poklesu nehlásí", () => {
    expect(signalySeznamu(souhrn({ zakazky30: 2, zakazkyPred30: 3 }), TED)).toEqual([]);
    expect(signalySeznamu(souhrn({ zakazky30: 4, zakazkyPred30: 20 }), TED).map((x) => x.id)).toContain("pokles-30");
  });
  it("zkušební období končí", () => {
    const s = signalySeznamu(souhrn({ obchod: "zkusebni", zkusebniDo: "2026-12-10T00:00:00Z" }), TED);
    expect(s.map((x) => x.id)).toContain("zkusebni-konci");
  });
  it("detail neodporuje seznamu: pokles 30 dní zůstane, když přesnější pravidlo nevznikne", () => {
    const s = souhrn({ zakazky30: 4, zakazkyPred30: 20 });
    const a = { zalozene: { dny: {}, posledni: null, uplne: true }, funkce: [], fakta: PRAZDNA_FAKTA } as unknown as AnalytikaServisu;
    expect(signalyDetailu(s, a, { stariDni: 30 }, TED).map((x) => x.id)).toContain("pokles-30");
  });
  it("pokles proti obvyklému týdnu potřebuje historii a dva slabé týdny", () => {
    const casy: string[] = [];
    for (let d = 14; d < 91; d++) for (let i = 0; i < 2; i++) casy.push(new Date(TED.getTime() - d * 86_400_000).toISOString());
    expect(poklesProtiObvyklemu(naDny(casy), TED, 30)).toBe("kratka_historie");
    const p = poklesProtiObvyklemu(naDny(casy), TED, 200);
    expect(p && p !== "kratka_historie" ? p.ted : -1).toBe(0);
    // Jeden slabý týden (dovolená) signál nespustí.
    const jedenTyden = [...casy];
    for (let d = 7; d < 14; d++) for (let i = 0; i < 2; i++) jedenTyden.push(new Date(TED.getTime() - d * 86_400_000).toISOString());
    expect(poklesProtiObvyklemu(naDny(jedenTyden), TED, 200)).toBeNull();
  });
});

describe("životní cyklus", () => {
  const zaklad = { zalozen: "2026-10-01T10:00:00Z", prvniZakazka: "2026-10-02T10:00:00Z", prvniDokoncena: null, zakazekCelkem: 5, sablonyUlozene: false, moduly: [], prvniPlatba: null };
  it("základní nastavení podle karty První kroky", () => {
    const kroky = krokyCyklu({ ...zaklad, config: { companyData: { name: "A", ico: "1", addressStreet: "U", addressCity: "M", phone: "1" }, abbreviation: "ABC" } }, { clenu: 1, plati: false, dnyZakazek: {}, ted: TED });
    expect(kroky.find((k) => k.id === "nastaveni")?.stav).toBe("hotovo");
    expect(chybiVNastaveni(kroky)).toEqual([]);
    expect(fazeCyklu(kroky)).toBe("Čeká: první dokončená zakázka");
  });
  it("chybějící zkratka a volitelné kroky nejsou povinné", () => {
    const kroky = krokyCyklu({ ...zaklad, config: { companyData: { name: "A", ico: "1", addressStreet: "U", addressCity: "M", phone: "1" } } }, { clenu: 1, plati: null, dnyZakazek: null, ted: TED });
    expect(chybiVNastaveni(kroky)).toEqual(["zkratku servisu"]);
    expect(kroky.filter((k) => k.volitelny).map((k) => k.id)).toEqual(["moduly", "placeny"]);
  });
  it("bez nastavení je stav nedostupný, ne nesplněný", () => {
    const kroky = krokyCyklu({ ...zaklad, config: null }, { clenu: null, plati: null, dnyZakazek: null, ted: TED });
    expect(kroky.find((k) => k.id === "nastaveni")?.stav).toBe("nevime");
    expect(chybiVNastaveni(kroky)).toBeNull();
  });
});

describe("období v kalendářních dnech", () => {
  it("pražská půlnoc v zimním i letním čase", async () => {
    const { pulnocPraha, zacatekObdobi, radaZeDnu } = await import("./rady");
    expect(pulnocPraha("2026-12-07").toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(pulnocPraha("2026-07-07").toISOString()).toBe("2026-07-06T22:00:00.000Z");
    expect(pulnocPraha("2026-10-25").toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(zacatekObdobi(TED, 1).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    expect(zacatekObdobi(TED, 30).toISOString()).toBe("2026-11-07T23:00:00.000Z");
    expect(radaZeDnu({ "2026-12-07": 2, "2026-12-01": 1 }, TED, 7).hodnoty).toEqual([1, 0, 0, 0, 0, 0, 2]);
  });
});

describe("seskupení grafu", () => {
  it("dny, týdny od konce a kalendářní měsíce", async () => {
    const { seskup, seskupeniProObdobi, radaZeDnu } = await import("./rady");
    const r = radaZeDnu({ "2026-12-07": 2, "2026-12-01": 1, "2026-11-30": 4 }, TED, 10);
    expect(seskup(r.dny, r.hodnoty, "den")).toHaveLength(10);
    const t = seskup(r.dny, r.hodnoty, "tyden");
    expect(t.map((b) => [b.od, b.do, b.hodnota, !!b.castecny])).toEqual([["2026-11-28", "2026-11-30", 4, true], ["2026-12-01", "2026-12-07", 3, false]]);
    const m = seskup(r.dny, r.hodnoty, "mesic");
    expect(m.map((b) => [b.od.slice(0, 7), b.hodnota, !!b.castecny])).toEqual([["2026-11", 4, true], ["2026-12", 3, true]]);
    expect(seskupeniProObdobi(7)).toEqual(["den"]);
    expect(seskupeniProObdobi(365)).toEqual(["tyden", "mesic"]);
  });
});
