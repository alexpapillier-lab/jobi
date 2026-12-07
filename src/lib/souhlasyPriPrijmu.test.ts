import { describe, it, expect } from "vitest";
import { souhlasyPredvyplnit, vsechnySouhlasy } from "./souhlasyPriPrijmu";
import { DRUHY_SOUHLASU, jePlatneZneni } from "../../supabase/functions/_shared/smsSouhlas";

describe("předvyplněné souhlasy při příjmu", () => {
  it("výchozí stav: nic předvyplněné", () => {
    expect(souhlasyPredvyplnit(null)).toBe(false);
    expect(souhlasyPredvyplnit({})).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: "true" })).toBe(false);
    expect(souhlasyPredvyplnit({ souhlasyPriPrijmuZaskrtnute: true })).toBe(true);
  });

  it("zaškrtne všechny druhy s oficiálním zněním", () => {
    const s = vsechnySouhlasy("iSwap Repair Point");
    expect(Object.keys(s).sort()).toEqual([...DRUHY_SOUHLASU].sort());
    for (const druh of DRUHY_SOUHLASU) expect(jePlatneZneni(druh, s[druh]!)).toBe(true);
  });
});
