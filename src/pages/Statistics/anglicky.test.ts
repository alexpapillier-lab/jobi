/** Statistiky anglicky: obrazovka se přeloží, soubory a e-mail zůstanou česky. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import en from "../../i18n/en.json";
import { nastavJazykProTest } from "../../i18n/jazyk";
import { cesky, nastavSlovnikProTest } from "../../i18n/preklad";
import { sestavPostrehy as sestavProEmail } from "../../../supabase/functions/_shared/statistikyPostrehy.ts";
import { vetaODph } from "../../../supabase/functions/_shared/statistikyDph.ts";
import { sestavPostrehy } from "./coSeZmenilo";
import { prepocetDph, stitekDph, vetaODphText } from "./dph";
import { dny, formatCurrencyRounded, monthLabelLong, monthLabelShort, procenta, zakazky } from "./format";
import { denDlouze } from "./hodiny";
import { PRAZDNE_KPI } from "./kpi";
import type { MarginRow } from "./margin";
import { popisObdobi, popisPorovnani } from "./obdobi";

const anglicky = () => { nastavJazykProTest("en"); nastavSlovnikProTest(en); };
const ceskyVse = () => { nastavJazykProTest(null); nastavSlovnikProTest(null); };
afterEach(ceskyVse);

const r = (name: string, count: number, revenue: number, marginPct: number): MarginRow => ({ key: name, name, count, revenue, cost: revenue * (1 - marginPct / 100), margin: (revenue * marginPct) / 100, marginPct, noCostData: false });
const vstup = (porovnani: string) => ({
  porovnani,
  opravy: [r("Baterie", 30, 30000, 67), r("Displej", 24, 41000, 47)],
  opravyPred: [r("Baterie", 22, 22000, 66), r("Displej", 22, 38000, 58)],
  pobocky: [], pobockyPred: [],
  kpi: { ...PRAZDNE_KPI, entriesWithoutCost: 3, entriesMissingPurchasePrice: 1 }, kpiPred: PRAZDNE_KPI,
});
const cervenec = { start: new Date(2026, 6, 1), end: new Date(2026, 6, 31) };

describe("česky se nic nemění", () => {
  it("stránka a e-mailový report píšou stejné věty", () => {
    const p = sestavPostrehy(vstup("oproti říjnu"));
    expect(p.length).toBeGreaterThanOrEqual(3);
    expect(p).toEqual(sestavProEmail(vstup("oproti říjnu")));
  });

  it("věta o DPH je stejná jako v e-mailovém reportu", () => {
    for (const platce of [true, false]) for (const cenySDph of [true, false]) for (const rezim of ["s", "bez"] as const) {
      const dph = { platce, cenySDph, sazba: 21 };
      expect(vetaODphText(dph, rezim)).toBe(vetaODph(dph, rezim));
    }
    expect(vetaODphText(null, "s")).toBe("");
  });
});

describe("anglicky", () => {
  beforeEach(anglicky);

  it("období a srovnání", () => {
    expect(popisObdobi("quarter", cervenec, -1)).toBe("Q3 2026");
    expect(popisObdobi("year", cervenec, -1)).toBe("2026");
    expect(popisPorovnani("month", cervenec, "predchozi")).toBe("vs July");
    expect(popisPorovnani("quarter", cervenec, "predchozi")).toBe("vs Q3");
    expect(monthLabelLong(2026, 2)).toBe("March 2026");
    expect(monthLabelShort(2026, 2)).toBe("Mar 26");
  });

  it("počty a procenta anglicky, částky dál v korunách a česky zapsané", () => {
    expect(dny(1)).toBe("1 day");
    expect(dny(2.5)).toBe("2.5 days");
    expect(zakazky(1200)).toBe("1,200 jobs");
    expect(procenta(12.5, 1)).toBe("12.5%");
    const castka = formatCurrencyRounded(12500);
    ceskyVse();
    expect(formatCurrencyRounded(12500)).toBe(castka);
  });

  it("co se změnilo, DPH a hodiny", () => {
    const p = sestavPostrehy(vstup("vs October"));
    expect(p[0].nadpis).toBe("Baterie is growing");
    expect(p[0].text).toContain("30× now, 22× before (vs October)");
    expect(stitekDph(prepocetDph({ platce: true, cenySDph: true, sazba: 21 }, "bez"))).toBe("excl. VAT");
    expect(denDlouze(0)).toBe("Monday");
    expect(denDlouze(6)).toBe("Sunday");
  });

  it("texty do exportu zůstanou česky a rozhraní potom pokračuje anglicky", () => {
    expect(cesky(() => popisObdobi("quarter", cervenec, -1))).toBe("3. kvartál 2026");
    expect(cesky(() => zakazky(1200))).toMatch(/^1\s200 zakázek$/);
    expect(() => cesky(() => { throw new Error("x"); })).toThrow("x");
    expect(popisObdobi("quarter", cervenec, -1)).toBe("Q3 2026");
  });
});
