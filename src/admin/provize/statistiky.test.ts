import { describe, expect, it } from "vitest";
import { souhrnProvizi, type PolozkaProvize as EkPolozka } from "../ekonomika/model";
import type { Mesic } from "../finance/model";
import {
  filtrujServisy, mesiceOd, nacistOd, nazevObdobi, nazevSrovnani, obdobiZParametru, penize, poMesicich, posunObdobi, postrehy, radkyExportu,
  rozdel, rozdilProtiEkonomice, rozklad, rozkladSedi, rozpad, souhrn, srovnavaci, tempo, vychoziObdobi, zkratRozpad, zRpc,
  SKUPINA_RUCNI, type StatData, type StatRadek,
} from "./statistiky";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

let dalsiId = 1;
const r = (o: Partial<StatRadek>): StatRadek => ({
  id: dalsiId++, servis: A, kod: `Z-${dalsiId}`, poradi: 0, zaklad: 1000, zakladPlny: null, sazba: 0.1, provize: 100,
  zapsanoAt: "2026-11-10T10:00:00Z", vyuctovaniId: null, vyrazeno: false, jenVyloucene: false, keKontrole: false,
  zakazka: true, pobocka: "Hlavní", znacka: "Apple", opravy: [{ nazev: "Výměna displeje", cena: 1000, pocita: true }], ...o,
});

/** Všechny druhy řádků, které provize_synchronizuj zapisuje (fiktivní data). */
const radky: StatRadek[] = [
  r({}),
  r({ zaklad: 505.55, provize: 50.56, zakladPlny: null }),
  // Zakázka s vyloučenou opravou: plná 3000, základ 2000.
  r({ zaklad: 2000, zakladPlny: 3000, provize: 200, opravy: [{ nazev: "Výměna displeje", cena: 2000, pocita: true }, { nazev: "Čištění", cena: 1000, pocita: false }] }),
  // Jen vyloučené opravy → automaticky vyřazeno s nulou.
  r({ zaklad: 0, zakladPlny: 800, provize: 0, vyrazeno: true, jenVyloucene: true }),
  // Ručně vyřazená zakázka (provize zůstává uložená, ale nepočítá se).
  r({ zaklad: 1500, zakladPlny: 1500, provize: 150, vyrazeno: true }),
  // Ručně vyřazená zakázka s vyloučenou opravou.
  r({ zaklad: 1000, zakladPlny: 1300, provize: 100, vyrazeno: true }),
  // Kontrola rozhodla „vlastní částka“: základ ručně snížen.
  r({ zaklad: 600, zakladPlny: 1000, provize: 60, keKontrole: true }),
  // Doplatek (poradi > 0), i záporný.
  r({ kod: "Z-DOP", poradi: 1, zaklad: 400, provize: 40 }),
  r({ kod: "Z-DOP", poradi: 2, zaklad: -100, provize: -10 }),
  // Starý import bez sazby.
  r({ sazba: null, provize: 77.77, zakazka: false, opravy: null, pobocka: null, znacka: null }),
  // Ruční a měsíční položky.
  r({ kod: "RUCNI-1", zaklad: 0, sazba: null, provize: -350, zakazka: false, opravy: null }),
  r({ kod: "MESICNI-2026-11", zaklad: 0, sazba: null, provize: 344, zakazka: false, opravy: null }),
  // Druhý servis, jiný měsíc a jiný rok.
  r({ servis: B, provize: 123.45, zaklad: 1234.5, znacka: "Samsung", pobocka: "Sever" }),
  r({ servis: B, provize: 99, zapsanoAt: "2026-10-31T23:59:00Z" }),
  r({ servis: B, provize: 88, zapsanoAt: "2025-11-03T08:00:00Z" }),
  r({ servis: A, provize: 66, zapsanoAt: "2026-12-04T08:00:00Z" }),
];

const ekPolozky: EkPolozka[] = radky.map((x) => ({ serviceId: x.servis, provize: x.provize, vyuctovaniId: x.vyuctovaniId, vyrazeno: x.vyrazeno, zapsanoAt: x.zapsanoAt }));
const listopad = { od: "2026-11" as Mesic, do: "2026-11" as Mesic };
const ekObdobi = (od: Mesic, d: Mesic) => ({ druh: "mesic" as const, od, do: d, nazev: "" });
const hal = (kc: number) => Math.round(kc * 100);

describe("statistiky provizí – shoda s Ekonomikou", () => {
  it("spočteno = „Vypočteno“ v Ekonomice (externí + interní) pro měsíc, čtvrtletí i rok", () => {
    for (const [od, d] of [["2026-11", "2026-11"], ["2026-10", "2026-12"], ["2026-01", "2026-12"], ["2025-11", "2026-12"]] as [Mesic, Mesic][]) {
      const ek = souhrnProvizi([], [], ekPolozky, new Set([B]), ekObdobi(od, d));
      const s = souhrn(radky, { od, do: d });
      expect(s.spocteno).toBe(hal(ek.externi.vypocteno + ek.interni.vypocteno));
      expect(rozdilProtiEkonomice(s, ekPolozky, [A, B], { od, do: d })).toBe(0);
    }
  });

  it("po zúžení na servis sedí s Ekonomikou toho servisu", () => {
    const jenA = filtrujServisy({ servisy: [{ id: A, nazev: "A", sazba: 0.1 }, { id: B, nazev: "B", sazba: 0.1 }], radky, vyuctovani: [], prijmy: [] }, [A]);
    const ek = souhrnProvizi([], [], ekPolozky, new Set([A]), ekObdobi("2026-11", "2026-11"));
    expect(souhrn(jenA.radky, listopad).spocteno).toBe(hal(ek.interni.vypocteno));
  });

  it("součet po měsících i každý rozpad dává spočteno", () => {
    const s = souhrn(radky, listopad);
    expect(poMesicich(radky, ["2026-11"])[0]).toBe(s.spocteno);
    const servisy = [{ id: A, nazev: "A", sazba: 0.1 }, { id: B, nazev: "B", sazba: 0.1 }];
    for (const dim of ["servis", "pobocka", "znacka", "oprava"] as const) {
      const sk = rozpad(radky, listopad, dim, servisy);
      expect(sk.reduce((a, x) => a + x.castka, 0)).toBe(s.spocteno);
      expect(zkratRozpad(sk, 2).reduce((a, x) => a + x.castka, 0)).toBe(s.spocteno);
    }
  });
});

describe("souhrn a rozklad", () => {
  const s = souhrn(radky, listopad);

  it("rozklad od plné ceny sedí na spočtenou provizi", () => {
    expect(rozkladSedi(s)).toBe(true);
    const k = rozklad(s);
    expect(k.slice(0, 6).reduce((a, x) => a + x.castka, 0)).toBe(k[6].castka);
  });

  it("rozklad sedí i na náhodných datech", () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const nahodne: StatRadek[] = [];
    for (let i = 0; i < 500; i++) {
      const plna = Math.round(rnd() * 500000) / 100;
      const zaklad = rnd() < 0.3 ? Math.round(plna * rnd() * 100) / 100 : plna;
      const sazba = [0.05, 0.1, 0.075, 0.12][Math.floor(rnd() * 4)];
      const auto = rnd() < 0.05, rucne = !auto && rnd() < 0.05;
      nahodne.push(r({ zaklad: auto ? 0 : zaklad, zakladPlny: zaklad === plna && rnd() < 0.5 ? null : plna, sazba, provize: auto ? 0 : Math.round(zaklad * sazba * 100) / 100,
        vyrazeno: auto || rucne, jenVyloucene: auto, poradi: rnd() < 0.1 ? 1 : 0, kod: rnd() < 0.03 ? "RUCNI-x" : rnd() < 0.03 ? "MESICNI-2026-11" : "Z" }));
    }
    expect(rozkladSedi(souhrn(nahodne, listopad))).toBe(true);
  });

  it("počty, kontrola, vyloučené a sazby", () => {
    expect(s.pocetZakazek).toBe(6); // A: 100, 50,56, 200, 60, import bez sazby; B: 123,45 (ruční, měsíční a doplatky ne)
    expect(s.keKontrole).toEqual({ pocet: 1, provize: 6000 });
    expect(s.mesicni).toBe(34400);
    expect(s.rucni).toBe(-35000);
    expect(s.doplatky).toBe(3000);
    expect(s.vyrazenoRucne).toBe(15000 + 10000);
    // Vyloučené: 100 (3000−2000) + 80 (jen vyloučené) + 30 (ručně vyřazená s vyloučenou) + 40 (vlastní částka)
    expect(s.vylouceno).toBe(10000 + 8000 + 3000 + 4000);
    expect(s.zakazekSVyloucenim).toBe(3);
    expect(s.smluvniSazba).toBeCloseTo(0.1, 5);
    expect(s.efektivniSazba).not.toBeNull();
    expect(s.efektivniSazba!).toBeLessThan(0.1);
  });

  it("prázdné období", () => {
    const p = souhrn(radky, { od: "2020-01", do: "2020-01" });
    expect(p.spocteno).toBe(0);
    expect(p.prumer).toBeNull();
    expect(p.efektivniSazba).toBeNull();
    expect(rozkladSedi(p)).toBe(true);
  });
});

describe("rozdel", () => {
  it("drží přesný součet a nezáporné díly", () => {
    expect(rozdel(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(rozdel(-100, [1, 1, 1])!.reduce((a, b) => a + b, 0)).toBe(-100);
    expect(rozdel(5, [0, 2, 0])).toEqual([0, 5, 0]);
    expect(rozdel(5, [0, 0])).toBeNull();
    for (const c of [1, 7, 12345, 99999]) expect(rozdel(c, [3, 7, 11, 13])!.reduce((a, b) => a + b, 0)).toBe(c);
  });

  it("oprava: provize se dělí podle ceny započítaných oprav", () => {
    const sk = rozpad([r({ provize: 200, opravy: [{ nazev: "Displej", cena: 3000, pocita: true }, { nazev: "Baterie", cena: 1000, pocita: true }, { nazev: "Čištění", cena: 500, pocita: false }] })], listopad, "oprava", []);
    expect(sk.map((x) => [x.nazev, x.castka])).toEqual([["Displej", 15000], ["Baterie", 5000]]);
  });

  it("ruční a měsíční položky jsou ve vlastní skupině, značky se sloučí bez ohledu na velikost písmen", () => {
    const sk = rozpad(radky, listopad, "znacka", []);
    expect(sk.find((x) => x.nazev === SKUPINA_RUCNI)!.castka).toBe(-35000 + 34400);
    const dva = rozpad([r({ znacka: "apple " }), r({ znacka: "Apple" })], listopad, "znacka", []);
    expect(dva).toHaveLength(1);
    expect(dva[0].pocet).toBe(2);
  });
});

describe("období", () => {
  const dnes = new Date(2026, 11, 10);
  it("výchozí je poslední celý měsíc", () => {
    expect(vychoziObdobi(dnes)).toEqual({ druh: "mesic", od: "2026-11", do: "2026-11" });
    expect(obdobiZParametru(undefined, undefined, dnes)).toEqual({ druh: "mesic", od: "2026-11", do: "2026-11" });
    expect(vychoziObdobi(new Date(2026, 0, 3))).toEqual({ druh: "mesic", od: "2025-12", do: "2025-12" });
  });
  it("čtvrtletí, rok, 12 měsíců a posun", () => {
    expect(obdobiZParametru("ctvrtleti", "2026-11", dnes)).toMatchObject({ od: "2026-10", do: "2026-12" });
    expect(obdobiZParametru("rok", "2026-05", dnes)).toMatchObject({ od: "2026-01", do: "2026-12" });
    expect(obdobiZParametru("12m", "2026-11", dnes)).toMatchObject({ od: "2025-12", do: "2026-11" });
    expect(posunObdobi({ druh: "ctvrtleti", od: "2026-10", do: "2026-12" }, -1)).toMatchObject({ od: "2026-07", do: "2026-09" });
    expect(posunObdobi({ druh: "12m", od: "2025-12", do: "2026-11" }, 1)).toMatchObject({ od: "2026-01", do: "2026-12" });
  });
  it("srovnání a názvy", () => {
    const o = vychoziObdobi(dnes);
    expect(srovnavaci(o, "minule")).toMatchObject({ od: "2026-10", do: "2026-10" });
    expect(srovnavaci(o, "loni")).toMatchObject({ od: "2025-11", do: "2025-11" });
    expect(nazevObdobi(o)).toBe("Listopad 2026");
    expect(nazevSrovnani(srovnavaci(o, "minule"))).toBe("s říjnem 2026");
    expect(nacistOd(o)).toBe("2024-12-01"); // graf a export potřebují 24 měsíců
  });
  it("nesmyslné parametry spadnou na výchozí", () => {
    expect(obdobiZParametru("xyz", "2026-99", dnes)).toEqual(vychoziObdobi(dnes));
  });
});

describe("tempo běžícího měsíce", () => {
  it("stejné dny minulého měsíce a loni, odhad až od 5. dne", () => {
    const t = tempo(radky, new Date(2026, 11, 10));
    expect(t.mesic).toBe("2026-12");
    expect(t.zatim).toBe(6600);
    expect(t.odhad).toBe(Math.round((6600 * 31) / 10));
    expect(t.minuly.mesic).toBe("2026-11");
    expect(t.minuly.stejneDny).toBe(souhrn(radky, listopad).spocteno); // všechno v listopadu je k 10.
    expect(t.loni.maData).toBe(false);
    expect(tempo(radky, new Date(2026, 11, 3)).odhad).toBeNull();
    const t2 = tempo(radky, new Date(2026, 10, 2));
    expect(t2.minuly.stejneDny).toBe(0); // 31. 10. je až za 2. dnem
    expect(t2.minuly.cely).toBe(9900);
    expect(t2.loni).toMatchObject({ maData: true, stejneDny: 0, cely: 8800 });
  });
});

describe("peníze a postřehy", () => {
  const d: StatData = {
    servisy: [{ id: A, nazev: "A", sazba: 0.1 }],
    radky: [r({ vyuctovaniId: 1, zapsanoAt: "2026-10-01T10:00:00Z" }), r({ vyuctovaniId: 2, zapsanoAt: "2026-10-20T10:00:00Z" })],
    vyuctovani: [
      { id: 1, serviceId: A, oznaceni: "V1", soucetProvize: 1000, createdAt: "2026-10-20T10:00:00Z", vyplacenoAt: null },
      { id: 2, serviceId: A, oznaceni: "V2", soucetProvize: 500, createdAt: "2026-11-25T10:00:00Z", vyplacenoAt: null },
      { id: 3, serviceId: A, oznaceni: "V3", soucetProvize: 300, createdAt: "2026-08-01T10:00:00Z", vyplacenoAt: "2026-08-05T10:00:00Z" },
    ],
    prijmy: [
      { id: "p1", vyuctovaniId: 1, prijato: "2026-10-21", castka: 400, zdroj: "ucet", fakturaId: null, zruseno: false, poznamka: null },
      { id: "p2", vyuctovaniId: 1, prijato: "2026-10-22", castka: 999, zdroj: "ucet", fakturaId: null, zruseno: true, poznamka: null },
    ],
  };
  const dnes = new Date("2026-12-10T12:00:00Z");
  const p = penize(d, mesiceOd("2026-08", "2026-12"), dnes);

  it("stáří nedoloženého, značka bez dokladu, toky po měsících", () => {
    expect(p.stari).toEqual({ do30: 50000, do60: 60000, nad60: 30000 });
    expect(p.jenZnacka).toBe(30000);
    expect(p.mesice.find((m) => m.mesic === "2026-10")).toEqual({ mesic: "2026-10", spocteno: 20000, vyuctovano: 100000, dolozeno: 40000 });
    expect(p.dniDoVyuctovani).toBe(Math.round((19 + 36) / 2));
    expect(p.dniDoPrijeti).toBeNull();
  });

  it("postřehy: varování o penězích přes 30 dní, změny jen nad prahem", () => {
    const ted = souhrn(radky, listopad), pred = souhrn(radky, { od: "2026-10", do: "2026-10" });
    const servisy = [{ id: A, nazev: "Servis A", sazba: 0.1 }, { id: B, nazev: "Servis B", sazba: 0.1 }];
    const ps = postrehy({ ted, pred, srovnani: "ve srovnání s říjnem 2026", rozpady: [{ dim: "servis", ted: rozpad(radky, listopad, "servis", servisy), pred: rozpad(radky, { od: "2026-10", do: "2026-10" }, "servis", servisy) }], penize: p });
    expect(ps.some((x) => x.akce === "dolozit" && /^900\s+Kč čeká/.test(x.nadpis))).toBe(true);
    expect(ps.some((x) => x.akce === "kontrola")).toBe(true);
    expect(ps.find((x) => x.typ === "up")?.nadpis).toMatch(/^Servis A \+/);
    expect(ps.length).toBeLessThanOrEqual(4);
    expect(postrehy({ ted: pred, pred: pred, srovnani: "x", rozpady: [], penize: { ...p, stari: { do30: 0, do60: 0, nad60: 0 } } }).filter((x) => x.typ !== "warn")).toEqual([]);
  });

  it("export: měsíce × servisy, součet spočteného sedí", () => {
    const e = radkyExportu({ ...d, servisy: [...d.servisy, { id: B, nazev: "B", sazba: 0.1 }], radky }, ["2026-11"]);
    expect(e[0][0]).toBe("Měsíc");
    const sloupec = e[0].indexOf("Spočtená provize (Kč)");
    expect(sloupec).toBeGreaterThan(0);
    expect(Math.round(e.slice(1).reduce((a, x) => a + Number(String(x[sloupec]).replace(",", ".")), 0) * 100)).toBe(souhrn(radky, listopad).spocteno);
  });
});

describe("zRpc", () => {
  it("převede odpověď funkce a nic navíc nepotřebuje", () => {
    const d = zRpc({
      servisy: [{ id: A, nazev: "Ukázka", sazba: "0.1" }],
      polozky: [{ id: 5, servis: A, kod: "Z1", poradi: 0, zaklad: "1000.00", zaklad_plny: null, sazba: 0.1, provize: "100.00", zapsano_at: "2026-11-01T10:00:00Z", vyuctovani_id: null, vyrazeno: false, jen_vyloucene: false, ke_kontrole: true, zakazka: true, pobocka: "P", znacka: null, opravy: [{ nazev: " Displej ", cena: 1000, pocita: false }] }],
      vyuctovani: [{ id: 9, servis: A, oznaceni: "2026-11", soucet_provize: "100", created_at: "2026-11-30T10:00:00Z", vyplaceno_at: null }],
      prijmy: [{ id: "x", vyuctovani_id: 9, prijato: "2026-12-01", castka: 100, zdroj: "ucet", zruseno: false }],
    });
    expect(d.servisy[0].sazba).toBe(0.1);
    expect(d.radky[0]).toMatchObject({ zaklad: 1000, provize: 100, keKontrole: true, znacka: null, opravy: [{ nazev: "Displej", cena: 1000, pocita: false }] });
    expect(d.vyuctovani[0]).toMatchObject({ id: 9, serviceId: A, soucetProvize: 100 });
    expect(d.prijmy[0]).toMatchObject({ vyuctovaniId: 9, castka: 100 });
    expect(zRpc(null)).toEqual({ servisy: [], radky: [], vyuctovani: [], prijmy: [] });
  });
});
