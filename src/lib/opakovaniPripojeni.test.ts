import { describe, expect, it } from "vitest";
import { ODSTUPY_OPAKOVANI_MS, dalsiPokusZaMs, textOdpoctu } from "./opakovaniPripojeni";

describe("opakování kontroly připojení", () => {
  it("odstup roste a zastaví se na minutě", () => {
    expect(dalsiPokusZaMs(1)).toBe(5_000);
    expect(dalsiPokusZaMs(2)).toBe(10_000);
    expect(dalsiPokusZaMs(3)).toBe(20_000);
    expect(dalsiPokusZaMs(5)).toBe(60_000);
    expect(dalsiPokusZaMs(50)).toBe(60_000);
  });

  it("nesmyslný počet neúspěchů dá nejkratší odstup, ne nekonečno", () => {
    expect(dalsiPokusZaMs(0)).toBe(5_000);
    expect(dalsiPokusZaMs(-3)).toBe(5_000);
    for (const ms of ODSTUPY_OPAKOVANI_MS) expect(Number.isFinite(ms) && ms > 0).toBe(true);
  });

  it("odpočet je čitelný", () => {
    expect(textOdpoctu(4_200)).toBe("za 5 s");
    expect(textOdpoctu(60_000)).toBe("za 1 min");
    expect(textOdpoctu(-1)).toBe("za 0 s");
  });
});
