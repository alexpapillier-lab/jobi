import { describe, it, expect } from "vitest";
import { sestavPostrehy } from "./coSeZmenilo";
import { PRAZDNE_KPI } from "./kpi";
import type { MarginRow } from "./margin";

const r = (key: string, count: number, revenue: number, marginPct: number, noCostData = false): MarginRow => ({
  key, name: key, count, revenue, cost: revenue * (1 - marginPct / 100), margin: (revenue * marginPct) / 100, marginPct, noCostData,
});

const zaklad = { porovnani: "oproti říjnu", opravy: [], opravyPred: [], pobocky: [], pobockyPred: [], kpi: PRAZDNE_KPI, kpiPred: PRAZDNE_KPI };

describe("co se změnilo", () => {
  it("najde rostoucí opravu, pokles marže a pobočku", () => {
    const p = sestavPostrehy({
      ...zaklad,
      opravy: [r("Výměna baterie", 30, 30000, 67), r("Výměna displeje", 24, 41000, 47)],
      opravyPred: [r("Výměna baterie", 22, 22000, 66), r("Výměna displeje", 22, 38000, 58)],
      pobocky: [{ ...r("b", 27, 38950, 68), name: "Brno" }],
      pobockyPred: [{ ...r("b", 22, 31400, 66), name: "Brno" }],
    });
    expect(p.map((x) => x.nadpis)).toEqual(["Výměna baterie roste", "Výměna displeje ztrácí marži", "Pobočka Brno"]);
    expect(p[0].text).toContain("30× místo 22× oproti říjnu");
    expect(p[1].text).toContain("47 % místo 58 %");
    expect(p[2].text).toContain("+24 %");
  });

  it("malé změny (2 kusy) nehlásí", () => {
    const p = sestavPostrehy({ ...zaklad, opravy: [r("A", 4, 4000, 50)], opravyPred: [r("A", 2, 2000, 50)] });
    expect(p).toEqual([]);
  });

  it("oprava, která zmizela, se hlásí jako úbytek", () => {
    const p = sestavPostrehy({ ...zaklad, opravy: [], opravyPred: [r("Kamera", 6, 6000, 50)] });
    expect(p[0].nadpis).toBe("Kamera ubývá");
    expect(p[0].oprava).toBeUndefined();
  });

  it("bez porovnání zůstanou jen varování o nákladech", () => {
    const p = sestavPostrehy({
      ...zaklad,
      porovnani: null,
      opravy: [r("A", 30, 30000, 67)],
      opravyPred: [r("A", 2, 2000, 66)],
      kpi: { ...PRAZDNE_KPI, entriesWithoutCost: 6, entriesMissingPurchasePrice: 2 },
    });
    expect(p.map((x) => x.typ)).toEqual(["warn", "warn"]);
    expect(p[0].nadpis).toBe("U 6 oprav chybí náklady");
    expect(p[1].nadpis).toBe("2 opravy mají díl bez nákupní ceny");
  });

  it("varování se vejde i při plném limitu", () => {
    const p = sestavPostrehy({
      ...zaklad,
      opravy: [r("Výměna baterie", 30, 30000, 67), r("Výměna displeje", 24, 41000, 47), r("Kamera", 1, 1000, 50)],
      opravyPred: [r("Výměna baterie", 22, 22000, 66), r("Výměna displeje", 22, 38000, 58), r("Kamera", 9, 9000, 50)],
      pobocky: [{ ...r("b", 27, 38950, 68), name: "Brno" }],
      pobockyPred: [{ ...r("b", 22, 31400, 66), name: "Brno" }],
      kpi: { ...PRAZDNE_KPI, entriesWithoutCost: 1 },
    });
    expect(p).toHaveLength(4);
    expect(p[3].typ).toBe("warn");
    expect(p[3].nadpis).toBe("U 1 opravy chybí náklady");
  });
});
