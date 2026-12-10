/**
 * DPH ve Statistikách: zisk plátce s cenami včetně DPH byl nadsazený o daň
 * (tržby s DPH − náklady). Teď je zisk vždy ze základu.
 */
import { describe, it, expect } from "vitest";
import { BEZ_PREPOCTU, prepocetDph, upravClena, upravDil, upravKpi, upravMesic, upravRadek, upravTechnika, upravZakazku } from "./dph";
import { PRAZDNE_KPI } from "./kpi";

const platceSDph = { platce: true, cenySDph: true, sazba: 21 };
const platceBezDph = { platce: true, cenySDph: false, sazba: 21 };
const neplatce = { platce: false, cenySDph: true, sazba: 21 };

const kpi = { ...PRAZDNE_KPI, totalRevenue: 1210, totalCosts: 400, totalDiscounts: 121, profit: 810, marginPct: 66.9, averageTicketPrice: 605 };

describe("plátce s cenami včetně DPH", () => {
  it("výchozí bez DPH: tržby bez daně, zisk ze základu", () => {
    const k = upravKpi(kpi, prepocetDph(platceSDph, "bez"));
    expect(k.totalRevenue).toBeCloseTo(1000, 6);
    expect(k.totalDiscounts).toBeCloseTo(100, 6);
    expect(k.averageTicketPrice).toBeCloseTo(500, 6);
    // Dřív 810 (1 210 − 400) – nadsazené o 210 Kč daně.
    expect(k.profit).toBeCloseTo(600, 6);
    expect(k.marginPct).toBeCloseTo(60, 6);
  });

  it("s DPH: tržby s daní, ale zisk a marže pořád bez daně", () => {
    const k = upravKpi(kpi, prepocetDph(platceSDph, "s"));
    expect(k.totalRevenue).toBeCloseTo(1210, 6);
    expect(k.profit).toBeCloseTo(600, 6);
    expect(k.marginPct).toBeCloseTo(60, 6);
  });

  it("řádek žebříčku, měsíc a zakázka počítají stejně", () => {
    const p = prepocetDph(platceSDph, "bez");
    const r = upravRadek({ key: "a", name: "Displej", count: 1, revenue: 1210, cost: 400, margin: 810, marginPct: 66.9, noCostData: false }, p);
    expect(r.revenue).toBeCloseTo(1000, 6);
    expect(r.margin).toBeCloseTo(600, 6);
    expect(r.marginPct).toBeCloseTo(60, 6);
    const m = upravMesic({ year: 2026, monthIndex: 10, count: 3, revenue: 1210, margin: 810 }, p);
    expect(m.revenue).toBeCloseTo(1000, 6);
    expect(m.margin).toBeCloseTo(600, 6);
    expect(m.count).toBe(3);
    const z = upravZakazku({ revenue: 1210, cost: 400 }, p);
    expect(z.margin).toBeCloseTo(600, 6);
  });

  it("tržba z práce techniků se přepočítá jako ostatní tržby", () => {
    const t = upravTechnika({ userId: "u", name: "Jana", prijato: 1, dokonceno: 1, odpracovanoHodin: 1, bezicichUseku: 0, hodiny: 2, trzbaHodin: 1210 }, prepocetDph(platceSDph, "bez"));
    expect(t.trzbaHodin).toBeCloseTo(1000, 6);
    expect(t.hodiny).toBe(2);
  });

  it("zisk může být záporný a bez tržby není marže NaN", () => {
    const k = upravKpi({ ...PRAZDNE_KPI, totalRevenue: 0, totalCosts: 500 }, prepocetDph(platceSDph, "bez"));
    expect(k.profit).toBe(-500);
    expect(k.marginPct).toBe(0);
  });
});

describe("plátce s cenami bez DPH", () => {
  it("bez DPH = beze změny, s DPH přidá daň jen k tržbám", () => {
    const bez = upravKpi({ ...kpi, totalRevenue: 1000, profit: 600 }, prepocetDph(platceBezDph, "bez"));
    expect(bez.totalRevenue).toBeCloseTo(1000, 6);
    expect(bez.profit).toBeCloseTo(600, 6);
    const s = upravKpi({ ...kpi, totalRevenue: 1000, profit: 600 }, prepocetDph(platceBezDph, "s"));
    expect(s.totalRevenue).toBeCloseTo(1210, 6);
    expect(s.profit).toBeCloseTo(600, 6);
    expect(s.marginPct).toBeCloseTo(60, 6);
  });
});

describe("neplátce", () => {
  it("žádný přepínač ani přepočet", () => {
    const p = prepocetDph(neplatce, "s");
    expect(p).toBe(BEZ_PREPOCTU);
    expect(p.prepinac).toBe(false);
    expect(upravKpi(kpi, p)).toBe(kpi);
  });

  it("neznámé nastavení (ještě se načítá) nic nepřepočítá", () => {
    expect(prepocetDph(null, "bez")).toBe(BEZ_PREPOCTU);
  });
});

describe("členové a díly (P2)", () => {
  const clen = {
    klic: "u1", userId: "u1", name: "Technik", prijato: 2, dokonceno: 1, opraveno: 1, odpracovanoHodin: 3, hodiny: 0,
    trzbaHodin: 0, trzba: 1210, naklad: 400, zisk: 810, dobaPrumer: 2, dobaMedian: 2, reklamace: 0,
    predchozi: { prijato: 1, dokonceno: 1, opraveno: 1, trzba: 605, naklad: 100, zisk: 505, dobaMedian: 1, reklamace: 0 },
  };

  it("plátce s cenami s DPH: zisk člena ze základu (1000 − 400), ne 1210 − 400", () => {
    const c = upravClena(clen, prepocetDph(platceSDph, "bez"));
    expect(c.trzba).toBeCloseTo(1000, 6);
    expect(c.zisk).toBeCloseTo(600, 6);
    expect(c.predchozi?.trzba).toBeCloseTo(500, 6);
    expect(c.predchozi?.zisk).toBeCloseTo(400, 6);
    const s = upravClena(clen, prepocetDph(platceSDph, "s"));
    expect(s.trzba).toBeCloseTo(1210, 6);
    expect(s.zisk).toBeCloseTo(600, 6);
  });

  it("neplátce: člen beze změny", () => {
    expect(upravClena(clen, prepocetDph(neplatce, "s"))).toBe(clen);
  });

  it("díl: ceník jako tržby, marže ze základu", () => {
    const d = upravDil({ prodej: 1210, nakladProMarzi: 400 }, prepocetDph(platceSDph, "bez"));
    expect(d.prodej).toBeCloseTo(1000, 6);
    expect(d.marze).toBeCloseTo(600, 6);
    const s = upravDil({ prodej: 1210, nakladProMarzi: 400 }, prepocetDph(platceSDph, "s"));
    expect(s.prodej).toBeCloseTo(1210, 6);
    expect(s.marze).toBeCloseTo(600, 6);
  });
});
